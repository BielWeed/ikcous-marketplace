#!/usr/bin/env node
/**
 * Roda, sob demanda e SÓ LEITURA, as conferências de pré/pós-publicação que
 * o `docs/runbooks/publicar-painel-cartao-devolucoes.md` (§0/§1) descrevia
 * como "cole no SQL Editor" — e o registro do ledger
 * (`supabase_migrations.schema_migrations`) para as faixas 72-74, 75-78 e
 * 79-82.
 * Chamado por `.github/workflows/conferir-banco-da-loja.yml`.
 *
 * USO (variáveis de ambiente, o mesmo estilo de aplicar-migrations.yml):
 *   SUPABASE_ACCESS_TOKEN  o segredo do repositório (o mesmo que publica
 *                          as functions e aplica migrations).
 *   PROJETO                "loja" (default), "sandbox", "ikcous-publicada" (a
 *                          CAF explícita) ou "savy" (a loja cliente explícita)
 *                          — NUNCA um ref cru. Resolvido para o ref de 20
 *                          letras por `resolverRef` (ver abaixo, achado da
 *                          rodada 2). A CAF usa SÓ SUPABASE_ACCESS_TOKEN_IKCOUS
 *                          e a Savy SÓ SUPABASE_ACCESS_TOKEN_SAVY (sem
 *                          fallback); nenhuma das duas roda o LEDGER, salvo a
 *                          faixa 92-202 (pré-checagem 8e obrigatória) e, SÓ na
 *                          CAF, a faixa 60-66 (pré-checagem 9a obrigatória).
 *   CONSULTA                nome (sem `.sql`) de um arquivo em
 *                          scripts/publicacao/consultas/, ou "backups".
 *   LEDGER                 "72-74", "75-78", "79-82", "83", "92-202" ou
 *                          "60-66" — pré-confere o schema, grava o ledger fixo
 *                          daquela faixa e confere 72-78 (ou 72-82/72-83/
 *                          72-202, para as faixas novas) depois. Mutuamente
 *                          exclusivo com CONSULTA (o workflow só passa um). Em
 *                          `ikcous-publicada` e `savy` SÓ a faixa 92-202 (o
 *                          backfill das migrations 92..202 sem a 201), com a
 *                          pré-checagem da 8e obrigatória; a faixa 60-66 (o
 *                          backfill do REGISTRO das 20261160..20261166, cujo
 *                          efeito já está vivo na CAF) é SÓ de
 *                          `ikcous-publicada`, com a 9a por ROL FECHADO.
 *
 *   node scripts/publicacao/conferir-banco.cjs
 *
 * REVISÃO DE RISCO DA RODADA 2 (26/09/2026) — o que mudou e por quê:
 *
 * 1. `projeto_ref` como TEXTO LIVRE ia direto para o path da URL, com um
 *    token válido para TODOS os projetos da conta. Provado contra um stub:
 *    "cafkrminfnokvgjqtkle/restart#" batia em POST /restart; e
 *    "x/../outroprojeto.../database/query#" fazia o INSERT do ledger ir
 *    para OUTRO projeto. Agora `PROJETO` só aceita "loja"/"sandbox"
 *    (`resolverRef`, lookup fechado + `Object.hasOwn` + regex
 *    `/^[a-z]{20}$/` antes de qualquer URL ser montada — o mesmo formato
 *    que o `openapi.json` da Management API declara para `ref`).
 *
 * 2. O ledger não conferia o que prometia gravar: `needs: conferir` no
 *    workflow só exigia que a consulta ESCOLHIDA não desse erro — o
 *    default `consulta = backups` nem olha o schema. Agora
 *    `conferirAntesDeGravar` roda as consultas de VERDADE da faixa (2a+2b
 *    para 72-74; 1a+1b para 75-78) pelo caminho só-leitura ANTES do
 *    INSERT, e aborta se vier 0 linha ou qualquer linha com `ok !== true`
 *    (a linha "loja existente com as 3 formas ligadas", de 2b, é dado ao
 *    vivo que muda legitimamente — ignorada). O `needs: conferir` saiu do
 *    workflow: ele nunca provava nada sobre a faixa escolhida.
 *
 * 3. "Só-leitura por construção" não era bem verdade: `contarStatements`
 *    divergia do lexer do Postgres em 4 casos adversariais (string E'' com
 *    escape de barra, identificador com `$` colado, comentário `--`
 *    terminado só por `\r`, tag de dollar-quote não-ASCII) — todos faziam
 *    o contador ver 1 statement enquanto o Postgres via 4 (com um COMMIT e
 *    um INSERT de verdade no meio). Os 4 casos foram corrigidos no lexer
 *    (ele continua útil para pegar erro de autoria — ver abaixo), MAS a
 *    barreira real agora é OUTRA: toda leitura vai para o endpoint
 *    dedicado `POST /v1/projects/{ref}/database/query/read-only`, que roda
 *    como `supabase_read_only_user` — um papel do BANCO sem grant de
 *    escrita, não uma promessa da aplicação. Mesmo que um arquivo futuro
 *    engane o contador, o papel não tem GRANT direto de INSERT/UPDATE/DDL
 *    em tabela nenhuma. (Frase corrigida na rodada 3 — ver o item 3 de
 *    baixo: isto NÃO cobre função `SECURITY DEFINER` executável por
 *    PUBLIC, que escreve com o privilégio de QUEM CRIOU a função, não do
 *    papel que a chamou.)
 *    Por isso o guard `BEGIN READ ONLY` (ver `comGuardaSomenteLeitura`) NÃO
 *    é mais usado nas chamadas de leitura: o endpoint é Beta e não
 *    documenta se aceita múltiplos statements, e arriscar um comportamento
 *    desconhecido não vale a pena quando o papel já é a barreira. Ele
 *    continua exportado e testado (prova básica em
 *    `scripts/publicacao/prova-readonly.cjs`: SELECT funciona,
 *    CREATE/INSERT isolados são barrados), mas NÃO é uma barreira
 *    hermética por si só — a suíte adversarial da rodada 2 mediu que
 *    `BEGIN READ ONLY;\nSELECT 1; COMMIT; INSERT ...;` GRAVA (o COMMIT
 *    fecha a transação read-only, e o INSERT seguinte roda numa nova
 *    transação implícita, read-write por padrão). É exatamente esse buraco
 *    — um COMMIT embutido no meio de um corpo que o contador leu errado
 *    como 1 statement — que o papel `supabase_read_only_user` fecha de
 *    verdade: falta de privilégio de escrita não se desfaz com COMMIT.

 *    Texto corrigido (a versão anterior deste comentário errava nos dois
 *    pontos): a Management API (postgres-meta) reduz um corpo com vários
 *    statements ao resultado do ÚLTIMO NÃO-VAZIO, não ao último statement
 *    por posição (`res.reverse().find(x => x.rows.length !== 0)` no
 *    `db.ts` do postgres-meta) — irrelevante para este script, porque cada
 *    chamada manda exatamente 1 statement, mas a alegação antiga era
 *    imprecisa. E "só leitura" vem do PAPEL do banco (`supabase_read_only_user`
 *    no endpoint dedicado), não de o parser deste arquivo estar certo.
 *
 * 4. O job do ledger e o `aplicar-migrations.yml` agora compartilham
 *    `concurrency: group: banco-da-loja` — o ledger não roda enquanto uma
 *    migration está sendo aplicada (e vice-versa).
 *
 * 5. `backups`: se `backups[]` vier vazio mas
 *    `physical_backup_data.latest_physical_backup_date_unix` existir (PITR
 *    ligado, sem backup discreto ainda listado), imprime essa data em vez
 *    de "(nenhum)".
 *
 * Sobre o GitHub Environment sugerido pela revisão ("banco-da-loja" com
 * revisor obrigatório): NÃO foi adicionado na rodada 2 — ver a nota grande
 * antes de `module.exports` no fim deste arquivo. A re-revisão da rodada 3
 * confirmou que a premissa ("ambiente inexistente falha fechado") estava
 * ERRADA — GitHub Actions cria o ambiente na hora, sem proteção nenhuma —
 * então a decisão de NÃO adicionar continua de pé.
 *
 * REVISÃO DE RISCO DA RODADA 3 (26/09/2026) — o que mudou e por quê:
 *
 * 1. `concurrency` com a fila padrão (`queue: single`) CANCELA o run
 *    pendente, não enfileira: A aplica 72, B (73) e C (74) são disparados
 *    → B é cancelado e C aplica 74 sem 73 no meio. `queue: max` (até 100
 *    pendentes, processados em ordem) é compatível com
 *    `cancel-in-progress: false` — adicionado nos dois workflows
 *    (`conferir-banco-da-loja.yml` e `aplicar-migrations.yml`).
 *
 * 2. A pré-checagem de 75-78 tratava dado ao vivo como estrutura: "75
 *    política padrão" (1a) — o dono pode mudar os prazos de devolução em
 *    Ajustes — e "76 cartão nasce desligado" (1a) — vira `false` DE
 *    PROPÓSITO depois do passo 6 do runbook (ligar o cartão). As duas
 *    entraram em `IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER`, mesmo motivo da linha
 *    das "3 formas" (2b).
 *
 * 3. O papel `supabase_read_only_user` sozinho NÃO barra uma função
 *    `SECURITY DEFINER` executável por PUBLIC que escreve — medido: uma
 *    `SELECT public.<funcao_definer_que_grava>()` roda com o privilégio de
 *    QUEM CRIOU a função (o dono do schema), não do papel que chamou o
 *    SELECT. O texto do item 3 acima foi corrigido para não prometer mais
 *    do que o papel entrega. Nova consulta,
 *    `4a-definer-alcancavel-pelo-leitor.sql`: lista (só o nome) toda
 *    função `SECURITY DEFINER` em `public` que `supabase_read_only_user`
 *    consegue executar — esperado 0 linhas; roda por conta do operador
 *    (não faz parte de nenhum fluxo automático, porque a defesa de
 *    verdade é revisar `GRANT`/`SECURITY DEFINER` na hora de escrever a
 *    função, não uma varredura periódica).
 *
 * 4. O lexer ainda divergia em 4 casos além dos P1-P4 (rodada 2):
 *    identificador terminado em `e`/`E` colado numa string (o `E` do meio
 *    de "name" não abre string estendida — só abre se o caractere ANTES do
 *    E/e não for de identificador), `$` depois de um símbolo não-ASCII ou
 *    de uma letra fora do BMP, e tag de dollar-quote sem ser letra Unicode
 *    "de verdade" (a regra do Postgres é bem mais simples: todo code point
 *    ≥ U+0080 conta como caractere de identificador/tag — não só os que a
 *    categoria Unicode chama de "letra"). Corrigido em
 *    `ehCaractereDeIdentificador` e na regex de tag. Além disso, o INSERT
 *    do ledger agora tem o SHA-256 pinado (`SHA256_DO_LEDGER`,
 *    `conferirHashDoLedger`) — o caminho de escrita não tem o papel
 *    restrito como rede de segurança, então não pode depender só da
 *    contagem de statements, que a experiência destas 3 rodadas mostrou
 *    que nunca fica garantidamente completa contra SQL adversarial.
 *
 * 5. `docs/runbooks/publicar-painel-cartao-devolucoes.md`: `projeto_ref`
 *    trocado por `projeto: loja` (o texto antigo sobrevivia como instrução
 *    obsoleta) + nota de que disparar pela API com `projeto_ref` depois
 *    do merge da rodada 2 dá 422 (o input não existe mais).
 *
 * REVISÃO DE RISCO DA RODADA 4 (26/09/2026) — "passa" para produção, com um
 * achado de código: `4a-definer-alcancavel-pelo-leitor.sql` (item 3 acima)
 * só olhava o schema `public` — o revisor provou que uma função `SECURITY
 * DEFINER` concedida a `PUBLIC` em QUALQUER OUTRO schema (ex.: um schema de
 * extensão) TAMBÉM escreve quando o papel de leitura a chama. A consulta
 * passou a varrer todo schema (menos `pg_catalog`/`information_schema`,
 * sistema do próprio Postgres) e a projetar `schema.função`, em vez de só
 * o nome. Ganhou também uma linha sentinela para "o papel não existe neste
 * projeto" (`to_regrole(...) IS NULL`) — sem ela, "0 linhas" seria ambíguo
 * entre "nada alcançável" (bom) e "não dava pra saber" (o resultado não
 * provava nada). Os dois outros achados da rodada foram fora de código:
 * `queue: max` nos dois workflows (validado contra o schema oficial do
 * GitHub Actions) e a fusão com o branch que trouxe a migration 80/81 e o
 * fix irmão de `projeto_ref` em `aplicar-migrations.yml`.
 */
/* eslint-disable security/detect-object-injection --
 * As "chaves" indexadas neste arquivo nunca vêm de entrada externa sem
 * portão: são posições inteiras (`i`, `j`, `idx`) andando sobre uma string
 * SQL local (dividirEmStatements), nomes de coluna que a PRÓPRIA resposta
 * da API declarou (extrairLinhas/formatarTabela), ou `REFS_POR_PROJETO[projeto]`
 * — que passa por `Object.hasOwn` ANTES do acesso (recusa `__proto__`,
 * `constructor` etc.) e cujo resultado ainda é validado por regex antes de
 * qualquer URL ser montada (resolverRef). Nunca uma chave escolhida por
 * quem chama o script que chegue a um efeito observável sem checagem. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const lojasCadastro = require("../frota/lojas.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const CONSULTAS_DIR = path.join(
  PROJECT_ROOT,
  "scripts",
  "publicacao",
  "consultas",
);
// A variável só existe para o teste de ponta a ponta contra um stub HTTP
// local (verificação desta tarefa); o workflow nunca a define, e o valor
// real de produção é sempre o host oficial da Management API.
const API_BASE =
  process.env.CONFERIR_BANCO_API_BASE || "https://api.supabase.com";
const FAIXAS_DE_LEDGER = ["72-74", "75-78", "79-82", "83", "92-202", "60-66"];
/** A ÚNICA faixa do ledger permitida nas lojas explícitas (`ikcous-publicada` e
 * `savy`) — 06/10/2026. A regra de antes ("a CAF não grava o ledger") continua
 * valendo para as faixas 72..83; esta é o BACKFILL das 9 migrations
 * 20261192..20261202 (sem a 201) que o apply central já deixa registradas daqui
 * para a frente, mas que na CAF subiram antes disso. Só vale com a pré-checagem
 * da 8e (todas as linhas ok=true, feita ANTES do INSERT em `rodarLedger`) e com
 * o INSERT fixo e pinado por SHA-256. */
const FAIXA_LEDGER_DAS_LOJAS_EXPLICITAS = "92-202";
/** A faixa 60-66 do ledger (06/10/2026): o backfill do REGISTRO das 7 migrations
 * 20261160..20261166, cujo efeito já está VIVO na CAF (o ledger salta de
 * 20261150 para 20261167). É SÓ de `ikcous-publicada`: nem `savy` (o ledger dela
 * não tem esse buraco) nem `loja`/`sandbox`/lojas de teste. Nunca aplica nada —
 * só grava as 7 linhas, depois da 9a toda ok=true, por ROL FECHADO. */
const FAIXA_LEDGER_SO_DA_CAF = "60-66";
/** O MAPA das faixas de ledger que cada loja explícita aceita (D4). Fora dele
 * (`loja`, `sandbox`, lojas de teste e qualquer outro alvo) nenhuma das duas. */
const FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA = {
  "ikcous-publicada": [
    FAIXA_LEDGER_DAS_LOJAS_EXPLICITAS,
    FAIXA_LEDGER_SO_DA_CAF,
  ],
  savy: [FAIXA_LEDGER_DAS_LOJAS_EXPLICITAS],
};
/** A mensagem de recusa do ledger das duas lojas que têm backfill histórico (o
 * texto de sempre); qualquer outra loja assinante usa a mensagem genérica de
 * `main`. */
const MENSAGEM_LEDGER_RECUSADO_POR_LOJA = {
  "ikcous-publicada":
    "FALHOU: o ledger não roda para ikcous-publicada (a CAF explícita é só leitura neste script, exceto as faixas 92-202 (pré-checagem da 8e) e 60-66 (pré-checagem da 9a), as duas por rol fechado)",
  savy: "FALHOU: o ledger não roda para savy (a loja cliente explícita é só leitura neste script, exceto a faixa 92-202, com a pré-checagem da 8e obrigatória)",
};

/** O cadastro de lojas (scripts/frota/lojas.json, validado ao carregar: falha
 * fechada se estiver torto). Antes (até 25/11/2026) os refs, os nomes de segredo
 * e as classes das lojas eram escritos à mão aqui e em cada script/workflow; agora
 * uma loja nova é UMA entrada no JSON. Os valores de hoje são os mesmos: loja,
 * sandbox, ikcous-publicada (a CAF explícita, segredo SUPABASE_ACCESS_TOKEN_IKCOUS)
 * e savy (a loja cliente real, segredo SUPABASE_ACCESS_TOKEN_SAVY). */
const CADASTRO_DE_LOJAS = lojasCadastro.carregarLojas();

/** Os projetos que este token alcança, SÓ os do cadastro (mesmos refs de
 * `publicar-functions.yml`). Nunca aceitar outro valor aqui: é isso que fecha a
 * injeção de `projeto_ref` da rodada 2 da revisão. `ikcous-publicada` e `savy`
 * são as lojas EXPLÍCITAS: segredo de NOME próprio e `expected_sha` igual ao do
 * run (conferido no workflow ANTES de qualquer requisição); `loja` e `sandbox`
 * não mudam de significado. */
const REFS_POR_PROJETO = lojasCadastro.refsPorProjeto(CADASTRO_DE_LOJAS);

/**
 * Resolve o projeto para o ref de 20 letras minúsculas — nunca aceita texto
 * livre. `Object.hasOwn` recusa `__proto__`/`constructor`/`toString` antes mesmo
 * de indexar o objeto; a regex depois é defesa em profundidade (o formato que o
 * próprio `openapi.json` da Management API declara para `ref`: minLength/
 * maxLength 20, pattern `^[a-z]+$`) — mesmo que o cadastro seja corrompido no
 * futuro, nenhuma URL chega a ser montada com algo fora desse formato. O 2º
 * parâmetro existe para teste (cadastro de fixture); em produção é sempre o
 * cadastro versionado.
 */
function resolverRef(projeto, refs = REFS_POR_PROJETO) {
  if (!Object.hasOwn(refs, projeto)) {
    throw new Error(
      `projeto desconhecido: "${projeto}" (use ${lojasCadastro.listaLegivel(Object.keys(refs))})`,
    );
  }
  const ref = refs[projeto];
  if (!/^[a-z]{20}$/.test(ref)) {
    throw new Error(`ref resolvido para "${projeto}" é inválido: "${ref}"`);
  }
  return ref;
}

/** Nomes (sem `.sql`) dos arquivos de consulta que aparecem no menu —
 * os do ledger não entram aqui, eles só são alcançáveis por `LEDGER`. */
function listarConsultas(dir = CONSULTAS_DIR) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- dir por padrão é a constante CONSULTAS_DIR; só um teste passa outro valor, também um caminho local fixo.
  const nomes = fs.readdirSync(dir);
  return nomes
    .filter((f) => f.endsWith(".sql") && !f.startsWith("ledger-"))
    .map((f) => f.slice(0, -4))
    .sort();
}

/**
 * Divide um texto SQL nos seus statements de NÍVEL SUPERIOR — um `;` dentro
 * de comentário de linha (`--`, terminado por `\n` OU `\r`), comentário de
 * bloco (`/* *​/`, aninhável), string simples (`'...'`, escapada por
 * duplicação, ou `E'...'`/`e'...'` com escape de barra), identificador
 * entre aspas (`"..."`) ou string delimitada (`$tag$...$tag$`, tag Unicode
 * — `$é$` é uma tag válida — e nunca disparada no MEIO de um identificador,
 * como em `x$y$`) NÃO fecha statement nenhum.
 *
 * Esta contagem NÃO é mais a barreira de "só leitura" (ver o cabeçalho do
 * arquivo — isso é o papel `supabase_read_only_user` do endpoint
 * dedicado). Ela continua útil como checagem de autoria: um arquivo de
 * consulta com mais de 1 statement por engano é recusado antes de
 * qualquer chamada de rede.
 */
/**
 * A regra real do Postgres para identificador/tag de dollar-quote: letra
 * ASCII, dígito, `_`, `$`, OU **qualquer code point ≥ U+0080** — não só
 * "letra Unicode" (`\p{L}`). É por isso que `€` (símbolo, categoria "Sc",
 * não "L") e `𝑥` (letra fora do BMP) contam como caractere de identificador
 * para o Postgres, mas não contavam para `\p{L}` (achados P6/P8 da rodada
 * 3). `codePointAt(0)` funciona certo mesmo se `ch` for só METADE de um par
 * substituto (surrogate) de um astral — ainda assim o valor numérico é
 * ≥ 0x80, então a checagem não precisa iterar por code point de verdade
 * para decidir "é caractere de identificador?", só para RECONHECER a tag
 * inteira (isso já é feito pela regex com a flag `u`, que trata pares
 * substitutos como um único code point).
 */
function ehCaractereDeIdentificador(ch) {
  if (!ch) return false;
  if (/[A-Za-z0-9_$]/.test(ch)) return true;
  return ch.codePointAt(0) >= 0x80;
}

/** Tag de dollar-quote: letra/`_` ASCII para abrir, dígito também para
 * continuar, OU `\P{ASCII}` (qualquer code point ≥ U+0080) nos dois casos —
 * `$€$` (achado P7, tag símbolo) e `$𝑥$` (tag fora do BMP) são tags
 * válidas para o Postgres, não só tag com letra Unicode "de verdade"
 * (`\p{L}` não bastava). Nomeada e declarada uma vez para o
 * `eslint-disable-next-line` de baixo mirar a linha certa mesmo depois de
 * o formatador reindentar o `.exec(...)` embutido. */
const PADRAO_TAG_DOLLAR_QUOTE =
  // eslint-disable-next-line security/detect-unsafe-regex -- grupo com um quantificador só, sem aninhamento; entrada é um .sql local desta pasta, nunca rede.
  /^\$((?:[A-Za-z_]|\P{ASCII})(?:[A-Za-z0-9_]|\P{ASCII})*)?\$/u;

function dividirEmStatements(sql) {
  const statements = [];
  let atual = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];

    if (c === "-" && sql[i + 1] === "-") {
      let fim = i + 2;
      while (fim < n && sql[fim] !== "\n" && sql[fim] !== "\r") fim++;
      // Consome até o fim da linha, incluindo UM terminador (\n ou \r) —
      // Postgres aceita qualquer um dos dois como fim de comentário `--`.
      const ateAqui = fim < n ? fim + 1 : fim;
      atual += sql.slice(i, ateAqui);
      i = ateAqui;
      continue;
    }

    if (c === "/" && sql[i + 1] === "*") {
      let profundidade = 1;
      let j = i + 2;
      while (j < n && profundidade > 0) {
        if (sql[j] === "/" && sql[j + 1] === "*") {
          profundidade++;
          j += 2;
          continue;
        }
        if (sql[j] === "*" && sql[j + 1] === "/") {
          profundidade--;
          j += 2;
          continue;
        }
        j++;
      }
      atual += sql.slice(i, j);
      i = j;
      continue;
    }

    if (c === "'") {
      // `E'...'`/`e'...'`: dentro da string, `\<qualquer coisa>` é um
      // escape (consome os DOIS caracteres) — sem isto, `E'\''` (uma
      // string de um caractere, a áspa, escapada por barra) engana o
      // lexer, que via a áspa escapada como o ÚLTIMO caractere de uma
      // string e a áspa seguinte (a de fechamento de verdade) como o
      // INÍCIO de um par `''` — string nunca fechava e engolia o resto do
      // arquivo, inclusive um `COMMIT; INSERT` de verdade.
      //
      // O `E`/`e` só abre string estendida se ELE MESMO não for o rabo de
      // um identificador mais longo — sem checar o caractere ANTES do E/e,
      // `name'...'` (um identificador que por acaso termina em "e", colado
      // numa string) era lido como `nam` + E-string, e o escape de barra
      // passava a valer onde não devia (achado P5 da rodada 3).
      const anteriorDaQuote = i > 0 ? sql[i - 1] : "";
      const doisAntesDaQuote = i > 1 ? sql[i - 2] : "";
      const ehEString =
        /[Ee]/.test(anteriorDaQuote) &&
        !ehCaractereDeIdentificador(doisAntesDaQuote);
      let j = i + 1;
      while (j < n) {
        if (ehEString && sql[j] === "\\") {
          j += 2;
          continue;
        }
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j++;
          break;
        }
        j++;
      }
      atual += sql.slice(i, j);
      i = j;
      continue;
    }

    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          j += 2;
          continue;
        }
        if (sql[j] === '"') {
          j++;
          break;
        }
        j++;
      }
      atual += sql.slice(i, j);
      i = j;
      continue;
    }

    if (c === "$") {
      // Um `$` colado depois de letra/dígito/`_`/`$`/qualquer code point
      // não-ASCII é parte do MESMO identificador (Postgres aceita isso em
      // identificador comum, só não como primeiro caractere) — `x$y$` é UM
      // identificador, não uma string delimitada; o mesmo vale para
      // `x€$a$` (símbolo não-ASCII, achado P6) e `𝑥$a$` (letra fora do
      // BMP, achado P8). Sem esta guarda, o `$` no meio era lido como
      // abertura de dollar-quote, o fechamento nunca era achado, e a
      // "string" engolia o resto do arquivo inteiro.
      const anterior = i > 0 ? sql[i - 1] : "";
      const dentroDeIdentificador = ehCaractereDeIdentificador(anterior);
      if (!dentroDeIdentificador) {
        const restante = sql.slice(i);
        const m = PADRAO_TAG_DOLLAR_QUOTE.exec(restante);
        if (m) {
          const delimitador = m[0];
          const fim = sql.indexOf(delimitador, i + delimitador.length);
          const j = fim === -1 ? n : fim + delimitador.length;
          atual += sql.slice(i, j);
          i = j;
          continue;
        }
      }
    }

    if (c === ";") {
      statements.push(atual);
      atual = "";
      i++;
      continue;
    }

    atual += c;
    i++;
  }
  if (atual.trim() !== "") statements.push(atual);
  return statements;
}

/** Um statement "vazio" (só comentário/espaço) não conta. */
function semComentarios(sql) {
  return sql
    .replace(/--[^\n\r]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
}

function contarStatements(sql) {
  return dividirEmStatements(sql).filter((s) => semComentarios(s) !== "")
    .length;
}

/** O guard: `BEGIN READ ONLY;` na frente, sem COMMIT. Provado
 * (scripts/publicacao/prova-readonly.cjs) contra os casos SIMPLES: SELECT
 * funciona, um CREATE/INSERT isolado é barrado. NÃO é uma barreira
 * hermética contra um corpo que embuta um COMMIT/ROLLBACK/END/`SET
 * TRANSACTION READ WRITE` no meio (medido na rodada 2: nesse caso o
 * guard é desfeito e a escrita seguinte roda de verdade) — por isso não é
 * mais chamado pelo caminho quente deste script (ver o cabeçalho: o
 * endpoint dedicado com `supabase_read_only_user` é a barreira real
 * agora). Continua exportado e testado como o que ele É: uma trava de
 * transação que ajuda contra escrita acidental simples, não contra SQL
 * adversarial. */
function comGuardaSomenteLeitura(selectUnico) {
  return `BEGIN READ ONLY;\n${selectUnico}`;
}

/**
 * A Management API (postgres-meta) devolve sempre um array achatado de
 * linhas (`data || []`, onde `data` já é o `.rows` do resultado reduzido
 * no servidor — `res.reverse().find(x => x.rows.length !== 0)`: o ÚLTIMO
 * resultado NÃO-VAZIO entre os statements do corpo, nunca simplesmente "o
 * último statement por posição"). Como este script manda sempre exatamente
 * 1 statement (para o endpoint de leitura E para o de escrita), essa
 * nuance não tem efeito prático aqui — mas o formato "um resultado
 * `{columns, rows}` por statement" que uma versão antiga deste comentário
 * alegava nunca foi observado contra o servidor real. Mantido como
 * fallback defensivo (não around dano), documentado corretamente agora.
 */
function extrairLinhas(corpoTexto) {
  let parsed;
  try {
    parsed = JSON.parse(corpoTexto);
  } catch {
    throw new Error(`resposta não é JSON: ${corpoTexto.slice(0, 300)}`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      `formato de resposta inesperado (esperava array): ${corpoTexto.slice(0, 300)}`,
    );
  }
  const ehFormatoPorStatement =
    parsed.length > 0 &&
    parsed.every(
      (x) =>
        x &&
        typeof x === "object" &&
        Array.isArray(x.rows) &&
        Array.isArray(x.columns),
    );
  if (ehFormatoPorStatement) {
    const ultimo = parsed[parsed.length - 1];
    return ultimo.rows.map((linha) =>
      Object.fromEntries(
        ultimo.columns.map((coluna, idx) => [coluna, linha[idx]]),
      ),
    );
  }
  return parsed;
}

/** Tabela legível de largura fixa — para o log e o $GITHUB_STEP_SUMMARY. */
function formatarTabela(linhas) {
  if (!Array.isArray(linhas) || linhas.length === 0) return "(nenhuma linha)";
  const colunas = Object.keys(linhas[0]);
  const larguras = colunas.map((c) =>
    Math.max(c.length, ...linhas.map((l) => String(l[c]).length)),
  );
  const formatarLinha = (valores) =>
    valores.map((v, i) => String(v).padEnd(larguras[i])).join(" | ");
  const separador = larguras.map((w) => "-".repeat(w)).join("-|-");
  return [
    formatarLinha(colunas),
    separador,
    ...linhas.map((l) => formatarLinha(colunas.map((c) => l[c]))),
  ].join("\n");
}

/** Só o que o design pede — hora do último backup (ou, na falta de um
 * backup discreto, a data mais recente de PITR físico), status, PITR e
 * total. Nada que pareça segredo. */
function resumoDeBackups(json) {
  const backups = Array.isArray(json.backups) ? [...json.backups] : [];
  backups.sort((a, b) => new Date(b.inserted_at) - new Date(a.inserted_at));
  const ultimo = backups[0];
  if (ultimo) {
    return {
      ultimoEm: ultimo.inserted_at,
      fonte: "backup",
      status: ultimo.status,
      pitrHabilitado: Boolean(json.pitr_enabled),
      total: backups.length,
    };
  }
  const pitrUnix = json.physical_backup_data?.latest_physical_backup_date_unix;
  if (typeof pitrUnix === "number") {
    return {
      ultimoEm: new Date(pitrUnix * 1000).toISOString(),
      fonte: "pitr",
      status: null,
      pitrHabilitado: Boolean(json.pitr_enabled),
      total: 0,
    };
  }
  return {
    ultimoEm: null,
    fonte: "nenhum",
    status: null,
    pitrHabilitado: Boolean(json.pitr_enabled),
    total: 0,
  };
}

function escreverResumo(markdown) {
  console.log(markdown);
  const destino = process.env.GITHUB_STEP_SUMMARY;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho vem do runner do GitHub Actions (GITHUB_STEP_SUMMARY), não de entrada de usuário.
  if (destino) fs.appendFileSync(destino, `${markdown}\n`);
}

/** Teto de uma requisição à Management API (leitura ou escrita). */
const TEMPO_LIMITE_DA_REQUISICAO_MS = 120_000;

/** Erro de HTTP com o status à mão: o `main` precisa distinguir 401/403 (sem
 * acesso à CAF = PARADA, nunca outro segredo) de qualquer outra falha. */
function erroDeHttp(status, texto) {
  const erro = new Error(`HTTP ${status}: ${texto.slice(0, 500)}`);
  erro.status = status;
  return erro;
}

/** Detecta objeto JSON de erro no topo da resposta (`{"error":...}` ou
 * `{"message":...}`), sem confundir arrays de linhas que tenham colunas com
 * esses nomes. */
function corpoTemErroDeTopo(texto) {
  let p;
  try {
    p = JSON.parse(texto);
  } catch {
    return false;
  }
  return (
    !Array.isArray(p) &&
    p !== null &&
    typeof p === "object" &&
    ("error" in p || "message" in p)
  );
}

/** POST genérico para a Management API. Falha (lança) em HTTP ≠ 2xx ou
 * erro no corpo — mesmo critério de `aplicar-migrations.yml`. Nunca loga
 * o token: ele só entra no header Authorization. */
async function chamarManagementApi(caminho, { token, corpo }) {
  const r = await fetch(`${API_BASE}${caminho}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(corpo),
    // Sem isto uma resposta que nunca chega prendia o job até o timeout do
    // workflow, sem mensagem. Na ESCRITA o estouro vira "ESTADO DESCONHECIDO"
    // (`gravarUmaVez`): o servidor pode ter gravado mesmo assim.
    signal: AbortSignal.timeout(TEMPO_LIMITE_DA_REQUISICAO_MS),
  });
  const texto = await r.text();
  if (!r.ok) throw erroDeHttp(r.status, texto);
  if (corpoTemErroDeTopo(texto)) {
    throw new Error(texto.slice(0, 500));
  }
  return texto;
}

/**
 * `POST /v1/projects/{ref}/database/query/read-only` — roda como
 * `supabase_read_only_user` (referência: openapi.json, operationId
 * `v1-read-only-query`, "[Beta] Run a sql query as supabase_read_only_user",
 * `x-fga-permissions: [["database_read"]]`). O corpo do endpoint dedicado é
 * só `{ query }` (schema `V1ReadOnlyQueryBody`: `query` + `parameters`
 * opcional — SEM `read_only`, que é exclusivo do endpoint de escrita).
 * Manda a consulta CRUA (sem `BEGIN READ ONLY`): o endpoint é Beta e não
 * documenta se aceita mais de um statement por corpo, e o papel do banco
 * já é a barreira — não vale arriscar um comportamento desconhecido.
 */
async function chamarLeitura({ ref, token, query }) {
  return chamarManagementApi(`/v1/projects/${ref}/database/query/read-only`, {
    token,
    corpo: { query },
  });
}

/** `POST /v1/projects/{ref}/database/query` — o ÚNICO caminho de escrita
 * deste script (o INSERT fixo do ledger, dentro de `rodarLedger`). Sem
 * guard, sem `read_only`. */
async function chamarEscrita({ ref, token, query }) {
  return chamarManagementApi(`/v1/projects/${ref}/database/query`, {
    token,
    corpo: { query },
  });
}

/** `GET /v1/projects/{ref}/database/backups` — referência: openapi.json,
 * operationId `v1-list-all-backups` (schema `V1BackupsResponse_Output`:
 * `region`, `walg_enabled`, `pitr_enabled`, `backups[]`,
 * `physical_backup_data`). */
async function buscarBackups({ ref, token }) {
  const r = await fetch(`${API_BASE}/v1/projects/${ref}/database/backups`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(TEMPO_LIMITE_DA_REQUISICAO_MS),
  });
  const corpo = await r.text();
  if (!r.ok) throw erroDeHttp(r.status, corpo);
  return JSON.parse(corpo);
}

async function rodarConsulta({ ref, token, consulta }) {
  const validas = listarConsultas();
  if (!validas.includes(consulta)) {
    throw new Error(
      `consulta desconhecida: "${consulta}" (esperava uma de: ${validas.join(", ")}, backups)`,
    );
  }
  const arquivo = path.join(CONSULTAS_DIR, `${consulta}.sql`);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- `consulta` já foi conferido contra `validas` (lista fixa do disco) duas linhas acima.
  const selectUnico = fs.readFileSync(arquivo, "utf8");
  const total = contarStatements(selectUnico);
  if (total !== 1) {
    throw new Error(
      `${consulta}.sql tem ${total} statements — precisa ser exatamente 1 SELECT`,
    );
  }
  const corpo = await chamarLeitura({ ref, token, query: selectUnico });
  const linhas = extrairLinhas(corpo);
  const tabela = formatarTabela(linhas);
  escreverResumo(
    `## Consulta \`${consulta}\` — projeto \`${ref}\`\n\n\`\`\`\n${tabela}\n\`\`\``,
  );
  // Linha para MÁQUINA (scripts/frota/publicar-release.mjs lê do log do run):
  // a evidência de prontidão de uma loja é "esta consulta, neste ref, neste
  // commit, N linhas, nenhuma ok=false". Só para consultas com coluna `ok`.
  const linhaVeredito = veredictoDaConsulta({
    consulta,
    ref,
    sha: process.env.GITHUB_SHA,
    linhas,
  });
  if (linhaVeredito) console.log(linhaVeredito);
}

/** `VEREDITO-CONSULTA consulta=… ref=… sha=… linhas=N ok_false=K ok_nao_booleano=J`, ou null sem coluna `ok`.
 * Nas consultas de ROL FECHADO (9a, 8e, 8k, 10a, 10b, 11a, 11b, 12a, 12b, 14a, 14b, 15a, 15b, 16a, 16b, 17a, 17b, 19a, 19b, 20a, 20b, 21a, 21b, 22a, 22b, 23a, 23b, 24a, 24b, 25a, 25b, 26a, 26b, 27a, 27b, 30a, 30b, 31a, 31b, 28a, 28b, 29a, 29b, 32a, 32b, 33a, 33b, 34a, 34b, 35a, 35b, 36a, 36b, 37a, 37b, 38a, 38b, 39a, 39b, 40a, 40b, 41a, 41b, 43a, 43b, 45a, 45b, 46a, 46b — `ROL_FECHADO_POR_CONSULTA`) a linha
 * ganha ` rol=ok` SÓ quando a resposta é EXATAMENTE o rol (colunas, itens, sem
 * faltar, repetir nem sobrar, `ok` booleano em todas); qualquer outra coisa sai
 * ` rol=invalido`, e o portão (`evidenciaDaProva`) nunca a trata como positiva. */
function veredictoDaConsulta({ consulta, ref, sha, linhas }) {
  const prefixo = `VEREDITO-CONSULTA consulta=${consulta} ref=${ref} sha=${sha || "local"}`;
  if (Object.hasOwn(ROL_FECHADO_POR_CONSULTA, consulta)) {
    const lista = Array.isArray(linhas) ? linhas : [];
    const estruturaOk =
      estruturaDoRolFechado(lista, ROL_FECHADO_POR_CONSULTA[consulta]) ===
        null && lista.every((l) => typeof l.ok === "boolean");
    const okFalse = lista.filter((l) => l && l.ok === false).length;
    const naoBooleano = lista.filter(
      (l) => !l || typeof l.ok !== "boolean",
    ).length;
    return `${prefixo} linhas=${lista.length} ok_false=${okFalse} ok_nao_booleano=${naoBooleano} rol=${estruturaOk ? "ok" : "invalido"}`;
  }
  if (!Array.isArray(linhas) || linhas.length === 0)
    return `${prefixo} linhas=0 ok_false=0 ok_nao_booleano=0`;
  if (!linhas.every((l) => l && Object.hasOwn(l, "ok"))) return null;
  const okFalse = linhas.filter((l) => l.ok === false).length;
  const naoBooleano = linhas.filter((l) => typeof l.ok !== "boolean").length;
  return `${prefixo} linhas=${linhas.length} ok_false=${okFalse} ok_nao_booleano=${naoBooleano}`;
}

async function rodarBackups({ ref, token }) {
  const json = await buscarBackups({ ref, token });
  const resumo = resumoDeBackups(json);
  const linhaUltimo =
    resumo.fonte === "pitr"
      ? `Último ponto de restauração (PITR, sem backup discreto ainda listado): ${resumo.ultimoEm}`
      : `Último backup: ${resumo.ultimoEm ?? "(nenhum)"}`;
  const texto = [
    linhaUltimo,
    `Status: ${resumo.status ?? "(nenhum)"}`,
    `PITR: ${resumo.pitrHabilitado ? "ligado" : "desligado"}`,
    `Total de backups: ${resumo.total}`,
  ].join("\n");
  escreverResumo(`## Backups — projeto \`${ref}\`\n\n\`\`\`\n${texto}\n\`\`\``);
}

/** As consultas que REALMENTE conferem o schema de cada faixa do ledger —
 * fixas, não o que o coordenador escolheu em `consulta` (achado da rodada
 * 2: `needs: conferir` só provava que ALGUMA consulta rodou sem erro, e o
 * default `backups` nem olha o schema). */
const CONSULTAS_DA_PRE_CHECAGEM_DO_LEDGER = {
  "72-74": ["2a-marcadores-72-74", "2b-objetos-72-74"],
  "75-78": ["1a-conferir-o-que-nasceu", "1b-conferir-marcadores"],
  "79-82": ["6a-conferir-79-a-82"],
  83: ["7a-conferir-83"],
  // O backfill 92-202 só grava se a 8e (o corpo vivo de cada função que 92..202
  // definem + os objetos que criam) der ok=true em TODAS as linhas.
  "92-202": ["8e-conferir-92-a-202-aplicado"],
  // O backfill 60-66 só grava se a 9a devolver EXATAMENTE o rol fechado, todo
  // ok=true (`conferirRolFechado`). A forma do ledger NÃO é da 9a: `rodarLedger`
  // a lê e a confere à parte (`classificarLedgerDa60a66`).
  "60-66": ["9a-conferir-60-a-66-aplicado"],
};

/** Linhas que são dado AO VIVO da loja — mudam legitimamente com o tempo ou
 * com uma decisão do dono — e não uma checagem estrutural. Ignoradas na
 * pré-checagem do ledger (achado #2 da rodada 3: sem isto, ligar o cartão
 * no passo 6 do runbook, ou o dono mudar o prazo padrão de devolução, faz
 * a pré-checagem de 75-78 falhar para sempre, mesmo com o schema certo):
 *   - "loja existente com as 3 formas ligadas" (2b) — quais formas de
 *     pagamento a loja aceita hoje;
 *   - "75 política padrão" (1a) — os prazos (7/30/90) são o SEED, não uma
 *     trava: o dono pode mudar em Ajustes → Trocas e devoluções;
 *   - "76 cartão nasce desligado" (1a) — só é `true` ANTES do passo 6;
 *     depois de ligar o cartão, esta linha vira `false` OK. */
const IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER = new Set([
  "loja existente com as 3 formas ligadas",
  "75 política padrão",
  "76 cartão nasce desligado",
]);

/** Roda as consultas fixas da faixa pelo caminho só-leitura e aborta
 * (lança) se vier 0 linha ou qualquer linha com `ok !== true` (fora as
 * ignoradas). Chamado ANTES do INSERT em `rodarLedger`. */
async function conferirAntesDeGravar({ ref, token, faixa }) {
  const consultasObrigatorias = CONSULTAS_DA_PRE_CHECAGEM_DO_LEDGER[faixa];
  for (const nomeConsulta of consultasObrigatorias) {
    const arquivo = path.join(CONSULTAS_DIR, `${nomeConsulta}.sql`);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- `nomeConsulta` vem só de CONSULTAS_DA_PRE_CHECAGEM_DO_LEDGER, uma lista fixa deste arquivo.
    const selectUnico = fs.readFileSync(arquivo, "utf8");
    const corpo = await chamarLeitura({ ref, token, query: selectUnico });
    const linhas = extrairLinhas(corpo);
    if (Object.hasOwn(ROL_FECHADO_POR_CONSULTA, nomeConsulta)) {
      // ROL FECHADO (9a e 8e): ver `conferirRolFechado`. A MESMA tabela
      // (`ROL_FECHADO_POR_CONSULTA`) que o veredito da consulta usa.
      conferirRolFechado({
        faixa,
        nomeConsulta,
        linhas,
        rol: ROL_FECHADO_POR_CONSULTA[nomeConsulta],
      });
      continue;
    }
    if (linhas.length === 0) {
      throw new Error(
        `pré-checagem do ledger ${faixa} falhou: ${nomeConsulta} devolveu 0 linhas`,
      );
    }
    for (const linha of linhas) {
      const rotulo = linha.item ?? linha.checagem ?? JSON.stringify(linha);
      if (IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER.has(rotulo)) continue;
      if (linha.ok !== true) {
        throw new Error(
          `pré-checagem do ledger ${faixa} falhou: ${nomeConsulta} tem "${rotulo}" com ok=${linha.ok}`,
        );
      }
    }
  }
}

/**
 * O ROL FECHADO das consultas de pré-checagem das faixas 60-66 (9a) e 92-202
 * (8e): os itens que a consulta devolve, cada um UMA vez. A pré-checagem das
 * faixas 72..83 só recusa "0 linhas" ou `ok !== true` — para elas isso já
 * bastava e mudar o critério delas é fora de escopo. Para estas duas é FRACO:
 * uma resposta PARCIAL (faltam itens, mas os presentes são ok=true), uma linha
 * duplicada, um item desconhecido ou um `ok` que não é o booleano `true`
 * autorizariam gravar o ledger de uma faixa cujo efeito não foi provado inteiro.
 * Gravar registro de migration NÃO tem desfazer barato (o portão passa a
 * acreditar que a faixa está lá), por isso o critério aqui é o de lista fechada
 * — e a Savy vai usar a 92-202. Nenhum rótulo destes está em
 * `IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER` (as faixas de rol fechado nem consultam
 * essa lista). tests/banco/lote-60-66-viva.cjs prova, num Postgres real, que
 * cada rol é EXATAMENTE o que a consulta devolve; tests/ci_conferir_banco_test.ts
 * prova que cada item de rol existe no .sql.
 */
const ROL_DA_9A = [
  "acl buscar_por_codigo_barras",
  "acl get_admin_orders_cancelados_recentes",
  "acl get_admin_orders_paged",
  "acl registrar_venda_presencial",
  "assinatura get_admin_orders_paged",
  "atributos buscar_por_codigo_barras",
  "atributos get_admin_orders_cancelados_recentes",
  "atributos get_admin_orders_paged",
  "atributos get_product_recommendations",
  "atributos limpar_cotacoes_fora_da_janela",
  "atributos registrar_venda_presencial",
  "atributos upsert_store_config",
  "coluna marketplace_orders.canal",
  "coluna marketplace_orders.vendedor_id",
  "coluna product_variants.codigo_barras",
  "coluna produtos.codigo_barras",
  "controle: funcoes de public visiveis a este papel",
  "corpo final buscar_por_codigo_barras",
  "corpo final get_admin_orders_cancelados_recentes",
  "corpo final get_admin_orders_paged",
  "corpo final get_product_recommendations",
  "corpo final limpar_cotacoes_fora_da_janela",
  "corpo final registrar_venda_presencial",
  "corpo final upsert_store_config",
  "default de store_config.free_shipping_min",
  "fk marketplace_orders.vendedor_id",
  "gatilho shipping_quotes_cache_limpa_ao_gravar",
  "indice idx_marketplace_orders_presencial",
  "indice product_variants_codigo_barras_unico",
  "indice produtos_codigo_barras_unico",
  "indice shipping_quotes_cache_created_at_idx",
  "privilegio authenticated le produtos.codigo_barras",
  "restricao marketplace_orders_canal_check",
  "restricao shipping_quotes_cache_chave_unica",
  "sobrecargas buscar_por_codigo_barras",
  "sobrecargas get_admin_orders_cancelados_recentes",
  "sobrecargas get_admin_orders_paged",
  "sobrecargas get_product_recommendations",
  "sobrecargas limpar_cotacoes_fora_da_janela",
  "sobrecargas registrar_venda_presencial",
  "sobrecargas upsert_store_config",
  "vista vw_produtos_admin colunas",
  "vista vw_produtos_admin definicao",
  "vista vw_produtos_admin opcoes",
  "vista vw_produtos_public colunas",
  "vista vw_produtos_public definicao",
  "vista vw_produtos_public opcoes",
];
const ROL_DA_8E = [
  "coluna order_refunds.criada_sob_autorizacao existe",
  "coluna order_refunds.mp_chargeback_case_id existe",
  "coluna order_refunds.mp_chargeback_id existe",
  "coluna order_refunds.mp_chargeback_valor_do_caso existe",
  "coluna order_refunds.post_autorizado_em existe",
  "controle: funcoes de public visiveis a este papel",
  "corpo final admin_devolucao_concluir",
  "corpo final admin_devolucao_decidir",
  "corpo final admin_devolucao_liberar_vinculo_reverso",
  "corpo final admin_devolucao_reemitir_reembolso",
  "corpo final admin_devolucao_registrar",
  "corpo final admin_devolucao_reprovar",
  "corpo final admin_devolucoes_listar",
  "corpo final autorizar_post_do_estorno",
  "corpo final cancelar_pedido_com_cobranca",
  "corpo final confirmar_pagamento",
  "corpo final confirmar_retorno_do_produto",
  "corpo final crm_clientes",
  "corpo final crm_visao",
  "corpo final devolucao_detalhe",
  "corpo final devolucao_elegibilidade",
  "corpo final devolucoes_do_pedido",
  "corpo final ensure_role_protection",
  "corpo final fin_caixa_abrir",
  "corpo final fin_caixa_atual",
  "corpo final fin_caixa_fechar",
  "corpo final fin_caixa_historico",
  "corpo final fin_caixa_movimentar",
  "corpo final fin_categoria_salvar",
  "corpo final fin_categorias_listar",
  "corpo final fin_conta_salvar",
  "corpo final fin_contas_listar",
  "corpo final fin_dre",
  "corpo final fin_extrato",
  "corpo final fin_lancamento_baixar",
  "corpo final fin_lancamento_cancelar",
  "corpo final fin_lancamento_salvar",
  "corpo final fin_previstos",
  "corpo final fin_resumo",
  "corpo final get_admin_analytics_v2",
  "corpo final get_admin_customers_paged",
  "corpo final get_admin_orders_cancelados_recentes",
  "corpo final get_admin_orders_paged",
  "corpo final get_admin_user_detail",
  "corpo final get_category_analytics",
  "corpo final get_coupon_stats",
  "corpo final get_retention_rate",
  "corpo final get_segmented_push_count",
  "corpo final get_segmented_push_targets",
  "corpo final handle_profile_role_sync_to_auth",
  "corpo final is_admin_atual",
  "corpo final painel_inicio",
  "corpo final pedido__mudar_status",
  "corpo final pedido__saldo_a_estornar",
  "corpo final prevent_role_change",
  "corpo final registrar_contestacao_no_ledger",
  "corpo final registrar_estorno_externo_do_mp",
  "corpo final registrar_estorno_manual",
  "corpo final registrar_pagamento_recebido",
  "corpo final registrar_venda_presencial",
  "corpo final rls_admin_atual",
  "corpo final salvar_config_pagamento_cartao",
  "corpo final salvar_politica_de_devolucao",
  "corpo final save_store_identity",
  "corpo final solicitar_estorno",
  "corpo final update_order_status_atomic",
  "corpo final upsert_store_config",
  "indice uq_order_refunds_pedido_contestacao existe",
  "indice uq_order_refunds_pedido_refund_mp existe",
  "politica marketplace_order_history.order_history_select_policy existe",
  "politica marketplace_order_items.order_items_select_policy existe",
  "politicas de public que citam rls_admin_atual",
  "tabela contestacoes_decisao_final existe",
];
/** O rol da 8k (subtotal divergente, ou as duas tabelas VAZIAS PROVADAS): as 20
 * linhas que scripts/publicacao/consultas/8k-subtotal-divergente-ou-vazia-provada.sql
 * devolve, cada uma UMA vez, sempre as mesmas (com dados, sem dados ou com papel
 * cego). Diferente da 9a e da 8e ela NÃO serve de pré-checagem do ledger: é o
 * diagnóstico exigido antes do apply do lote 92-202 (`conferenciasAntesDoApply`),
 * e o portão só a aceita como POSITIVA com ` rol=ok` no veredito.
 * tests/banco/subtotal-vazia-provada-viva.cjs prova, num Postgres real, que este
 * rol é EXATAMENTE o que a consulta devolve. */
const ROL_DA_8K = [
  "  dos quais sem nenhum item",
  "controle: itens de pedido visiveis",
  "controle: pedidos visiveis",
  "marketplace_order_items.id: tipo",
  "marketplace_order_items.order_id: tipo",
  "marketplace_order_items.price: tipo",
  "marketplace_order_items.quantity: tipo",
  "marketplace_order_items: metadados do papel efetivo",
  "marketplace_order_items: relkind",
  "marketplace_order_items: row_security_active",
  "marketplace_order_items: select de tabela inteira",
  "marketplace_orders.id: tipo",
  "marketplace_orders.subtotal: tipo",
  "marketplace_orders: metadados do papel efetivo",
  "marketplace_orders: relkind",
  "marketplace_orders: row_security_active",
  "marketplace_orders: select de tabela inteira",
  "papel efetivo",
  "pedidos com soma dos itens diferente do subtotal",
  "vazia provada",
];
/** O rol da 10a (a prova de objetos do lote da migration 20261203000000, cupons
 * desligados não dão desconto — issue #645): as 21 linhas que
 * scripts/publicacao/consultas/10a-conferir-cupons-desligados-aplicado.sql devolve,
 * cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira
 * `AUSENTE` na própria linha, nunca some uma linha). Como a 8k, NÃO serve de
 * pré-checagem de ledger (o lote não tem backfill: é de apply normal): o portão a
 * lê como `consulta` do lote e só a aceita como POSITIVA ou NEGATIVA com ` rol=ok`.
 * tests/banco/cupons-desligados-portao-viva.cjs prova, num Postgres real, que este
 * rol é EXATAMENTE o que a consulta devolve. */
const ROL_DA_10A = [
  "controle: funcoes de public visiveis a este papel",
  "funcao do gatilho: EXECUTE para PUBLIC",
  "funcao do gatilho: EXECUTE para anon",
  "funcao do gatilho: EXECUTE para authenticated",
  "funcao do gatilho: SECURITY DEFINER",
  "funcao do gatilho: corpo (sha256)",
  "funcao do gatilho: linguagem e retorno",
  "funcao do gatilho: search_path",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: condicao WHEN",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: existe em marketplace_orders",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: funcao executada",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: habilitado",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: momento e evento",
  "indice marketplace_orders_chave_da_compra_unica: definicao",
  "indice marketplace_orders_chave_da_compra_unica: existe",
  "validate_coupon_secure_v2: EXECUTE para PUBLIC",
  "validate_coupon_secure_v2: EXECUTE para authenticated",
  "validate_coupon_secure_v2: SECURITY DEFINER",
  "validate_coupon_secure_v2: corpo (sha256)",
  "validate_coupon_secure_v2: search_path",
  "validate_coupon_secure_v2: sobrecargas",
];

/** O rol da 10b (a consulta de AUSÊNCIA do mesmo lote, `ausenciaConfirmadaPor`): as
 * 6 linhas que scripts/publicacao/consultas/10b-antes-cupons-desligados-gatilho-e-corpo.sql
 * devolve — o que o pré-voo da migration exige, lido ANTES de aplicar. */
const ROL_DA_10B = [
  "coluna marketplace_orders.coupon_id: existe",
  "coluna store_config.enable_coupons: existe",
  "controle: funcoes de public visiveis a este papel",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: ausente em marketplace_orders",
  "validate_coupon_secure_v2: corpo e o baseline (sha256)",
  "validate_coupon_secure_v2: sobrecargas",
];
/** O rol da 11a (a prova de objetos do lote da migration 20261204000000, a venda do
 * balcão se anula no mesmo dia): as 14 linhas que
 * scripts/publicacao/consultas/11a-conferir-anular-venda-presencial-aplicado.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente
 * vira `AUSENTE` na própria linha). Como a 10a, NÃO serve de pré-checagem de ledger
 * (o lote não tem backfill: é de apply normal). tests/banco/anular-venda-portao-viva.cjs
 * prova, num Postgres real, que este rol é EXATAMENTE o que a consulta devolve. */
const ROL_DA_11A = [
  "anular_venda_presencial: EXECUTE para PUBLIC",
  "anular_venda_presencial: EXECUTE para anon",
  "anular_venda_presencial: EXECUTE para authenticated",
  "anular_venda_presencial: EXECUTE para service_role",
  "anular_venda_presencial: SECURITY DEFINER",
  "anular_venda_presencial: corpo (sha256)",
  "anular_venda_presencial: linguagem e retorno",
  "anular_venda_presencial: search_path",
  "anular_venda_presencial: sobrecargas",
  "controle: funcoes de public visiveis a este papel",
  "dependencia devolver_estoque(uuid): existe",
  "dependencia fin__dia e fin__hoje: existem",
  "dependencia is_admin_atual(): existe",
  "dependencia pedido__mudar_status(...): existe",
];
/** O rol da 11b (a consulta de AUSÊNCIA do mesmo lote, `ausenciaConfirmadaPor`): as 8
 * linhas que scripts/publicacao/consultas/11b-antes-anular-venda-presencial-funcao-ausente.sql
 * devolve — o que o pré-voo da migration exige, lido ANTES de aplicar. */
const ROL_DA_11B = [
  "anular_venda_presencial: ausente",
  "colunas usadas: existem",
  "controle: funcoes de public visiveis a este papel",
  "dependencia devolver_estoque(uuid): existe",
  "dependencia fin__dia e fin__hoje: existem",
  "dependencia is_admin(): existe",
  "dependencia is_admin_atual(): corpo e o esperado (md5)",
  "dependencia pedido__mudar_status(...): corpo e o esperado (md5)",
  "tabelas usadas: existem",
];
/** O rol da 12a (a prova de objetos do lote das migrations 20261205000000 e
 * 20261206000000, o cupom preso diz quando a vaga volta e a vaga do pedido nunca
 * cobrado volta em 1 h): as 24 linhas que
 * scripts/publicacao/consultas/12a-conferir-cupom-preso-aplicado.sql devolve, cada uma
 * UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na
 * própria linha). Como a 10a e a 11a, NÃO serve de pré-checagem de ledger (o lote não
 * tem backfill: é de apply normal). A linha do job do cron diz `NAO VERIFICAVEL` (e
 * fica ok) só quando a RLS do cron.job vale para o papel (row_security_active) e ele
 * não vê job nenhum: ver o cabeçalho da consulta.
 * tests/banco/cupom-preso-portao-viva.cjs prova, num Postgres real, que este rol é
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_12A = [
  "controle: funcoes de public visiveis a este papel",
  "cupom__vaga_volta_em: EXECUTE para PUBLIC, anon, authenticated e service_role",
  "cupom__vaga_volta_em: corpo (sha256)",
  "cupom__vaga_volta_em: sobrecargas",
  "dependencia auth.uid(): existe",
  "dependencia devolver_uso_cupom(uuid): existe",
  "devolver_cupons_de_pedidos_mortos: EXECUTE para PUBLIC",
  "devolver_cupons_de_pedidos_mortos: EXECUTE para anon",
  "devolver_cupons_de_pedidos_mortos: EXECUTE para authenticated",
  "devolver_cupons_de_pedidos_mortos: SECURITY DEFINER",
  "devolver_cupons_de_pedidos_mortos: corpo (sha256)",
  "devolver_cupons_de_pedidos_mortos: search_path",
  "devolver_cupons_de_pedidos_mortos: sobrecargas",
  "donos da varredura e da RPC: EXECUTE no auxiliar",
  "job devolver-cupons-de-pedidos-mortos: agendado a cada 15 min e ativo",
  "vaga_do_cupom_presa: EXECUTE para PUBLIC",
  "vaga_do_cupom_presa: EXECUTE para anon",
  "vaga_do_cupom_presa: EXECUTE para authenticated",
  "vaga_do_cupom_presa: EXECUTE para service_role",
  "vaga_do_cupom_presa: SECURITY DEFINER",
  "vaga_do_cupom_presa: corpo (sha256)",
  "vaga_do_cupom_presa: linguagem e retorno",
  "vaga_do_cupom_presa: search_path",
  "vaga_do_cupom_presa: sobrecargas",
];
/** O rol da 12b (a consulta de AUSÊNCIA do mesmo lote, `ausenciaConfirmadaPor`): as 10
 * linhas que scripts/publicacao/consultas/12b-antes-cupom-preso-funcoes-ausentes.sql
 * devolve — o que os pré-voos das duas migrations exigem, lido ANTES de aplicar. */
const ROL_DA_12B = [
  "colunas usadas: existem",
  "controle: funcoes de public visiveis a este papel",
  "cupom__vaga_volta_em: ausente",
  "dependencia auth.uid(): existe",
  "dependencia devolver_uso_cupom(uuid): existe",
  "devolver_cupons_de_pedidos_mortos: corpo e o da 20260970 (sha256)",
  "devolver_cupons_de_pedidos_mortos: sobrecargas",
  "job devolver-cupons-de-pedidos-mortos: agendado a cada 15 min e ativo",
  "tabelas usadas: existem",
  "vaga_do_cupom_presa: ausente",
];
/** O rol da 14a (a prova de objetos do lote da migration 20261207000000, o contador
 * duplicado do cupom morre — apaga `coupons.used_count`): as 4 linhas que
 * scripts/publicacao/consultas/14a-conferir-contador-duplicado-apagado.sql devolve, cada
 * uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na
 * própria linha). Como a 10a, a 11a e a 12a, NÃO serve de pré-checagem de ledger (o lote
 * não tem backfill: é de apply normal).
 * tests/banco/contador-duplicado-portao-viva.cjs prova, num Postgres real, que este rol é
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_14A = [
  "controle: funcoes de public visiveis a este papel",
  "coupons.usage_count: forma do baseline (integer, aceita NULL, DEFAULT 0)",
  "coupons.used_count: coluna",
  "public.coupons: tabela",
];
/** O rol da 14b (a consulta do ANTES do mesmo lote, `ausenciaConfirmadaPor`): as 13
 * linhas que scripts/publicacao/consultas/14b-antes-contador-duplicado-coluna-presente-e-zerada.sql
 * devolve — a condição em que o dono aprovou apagar (coluna PRESENTE e zerada, nada
 * dependendo dela), lida ANTES de aplicar. Aqui o "antes" é o contrário da 10b/11b/12b:
 * a coluna tem de EXISTIR. */
const ROL_DA_14B = [
  "controle: funcoes de public visiveis a este papel",
  "coupons.usage_count: forma do baseline (integer, aceita NULL, DEFAULT 0)",
  "coupons.used_count: coluna presente",
  "coupons.used_count: comentario proprio",
  "coupons.used_count: dependentes (fora o default da propria coluna)",
  "coupons.used_count: forma do baseline (integer, aceita NULL, DEFAULT 0)",
  "coupons.used_count: linhas com valor diferente de 0 (NULL conta)",
  "coupons.used_count: permissao propria por coluna (attacl)",
  "funcoes de qualquer schema que citam used_count",
  "gatilhos que citam used_count",
  "politicas de public que citam used_count",
  "public.coupons: a seguranca por linha vale para este papel",
  "visoes de public que citam used_count",
];
/** O rol da 15a (a prova de objetos do lote da migration 20261208000000, o checkout mostra os cupons
 * da cliente): as 37 linhas que scripts/publicacao/consultas/15a-conferir-cupons-do-checkout-aplicado.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na
 * própria linha, nunca some uma linha). Como a 10a, a 11a, a 12a e a 14a, NÃO serve de pré-checagem de
 * ledger (o lote não tem backfill: é de apply normal): o portão a lê como `consulta` do lote e só a
 * aceita como POSITIVA ou NEGATIVA com ` rol=ok`.
 * tests/banco/cupons-do-checkout-portao-viva.cjs prova, num Postgres real, que este rol é EXATAMENTE o
 * que a consulta devolve. */
const ROL_DA_15A = [
  "admin_cupom_clientes: EXECUTE",
  "admin_cupom_clientes: corpo (sha256)",
  "admin_cupom_clientes: forma",
  "admin_cupom_clientes: sobrecargas",
  "admin_cupom_definir_clientes: EXECUTE",
  "admin_cupom_definir_clientes: corpo (sha256)",
  "admin_cupom_definir_clientes: forma",
  "admin_cupom_definir_clientes: sobrecargas",
  "controle: funcoes de public visiveis a este papel",
  "coupons.alcance: CHECK coupons_alcance_check",
  "coupons.alcance: coluna (tipo, NOT NULL, default)",
  "cupom_clientes: colunas",
  "cupom_clientes: politicas (nome, comando, papeis)",
  "cupom_clientes: privilegios de PUBLIC",
  "cupom_clientes: privilegios de anon",
  "cupom_clientes: privilegios de authenticated",
  "cupom_clientes: regra da politica de leitura",
  "cupom_clientes: seguranca por linha (RLS) ligada",
  "cupons_do_checkout: EXECUTE",
  "cupons_do_checkout: corpo (sha256)",
  "cupons_do_checkout: forma",
  "cupons_do_checkout: sobrecargas",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: condicao WHEN",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: existe em marketplace_orders",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: funcao executada",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: habilitado",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: momento e evento",
  "gatilhos de cupom no pedido: ordem de disparo",
  "indice marketplace_orders_chave_da_compra_unica: definicao",
  "pedido_com_cupom_so_nasce_para_a_lista: EXECUTE",
  "pedido_com_cupom_so_nasce_para_a_lista: corpo (sha256)",
  "pedido_com_cupom_so_nasce_para_a_lista: forma",
  "pedido_com_cupom_so_nasce_para_a_lista: sobrecargas",
  "validate_coupon_secure_v2: EXECUTE",
  "validate_coupon_secure_v2: corpo (sha256)",
  "validate_coupon_secure_v2: forma",
  "validate_coupon_secure_v2: sobrecargas",
];
/** O rol da 15b (a consulta de AUSÊNCIA do lote da migration 20261208000000,
 * `ausenciaConfirmadaPor`): as 15 linhas que
 * scripts/publicacao/consultas/15b-antes-cupons-do-checkout-pecas-ausentes.sql devolve — o que o
 * pré-voo da migration exige (colunas, funções do admin atual, gatilho da 20261203000000 ativo,
 * índice único da chave de compra, corpo da validação igual ao da 20261203000000) e a AUSÊNCIA de
 * tudo que ela cria, lidos ANTES de aplicar. Como a 10b/11b/12b, e ao contrário da 14b, o "antes"
 * aqui é a ausência dos objetos novos.
 * tests/banco/cupons-do-checkout-portao-viva.cjs prova, num Postgres real, que este rol é
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_15B = [
  "admin_cupom_clientes: funcao",
  "admin_cupom_definir_clientes: funcao",
  "colunas que as pecas da migration leem: existem",
  "controle: funcoes de public visiveis a este papel",
  "coupons.alcance: coluna",
  "coupons_alcance_check: constraint",
  "cupom_clientes: tabela",
  "cupons_do_checkout: funcao",
  "gatilho tr_pedido_com_cupom_exige_a_chave_ligada: ativo (BEFORE INSERT)",
  "gatilho tr_pedido_com_cupom_so_nasce_para_a_lista: ausente em marketplace_orders",
  "indice marketplace_orders_chave_da_compra_unica: definicao",
  "is_admin, is_admin_atual e rls_admin_atual: existem",
  "pedido_com_cupom_so_nasce_para_a_lista: funcao",
  "validate_coupon_secure_v2: corpo e o da 20261203000000 (sha256)",
  "validate_coupon_secure_v2: sobrecargas",
];
/** O rol da 16a (a prova de objetos do lote das migrations 20261209000000 e 20261210000000, o cupom
 * do PIX anulado volta em minutos): as 32 linhas que
 * scripts/publicacao/consultas/16a-conferir-pix-anulado-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na própria linha, nunca some uma
 * linha). Como a 10a, a 11a, a 12a, a 14a e a 15a, NÃO serve de pré-checagem de ledger (o lote não tem
 * backfill: é de apply normal): o portão a lê como `consulta` do lote e só a aceita como POSITIVA ou
 * NEGATIVA com ` rol=ok`.
 * tests/banco/cupom-pix-anulado-portao-viva.cjs prova, num Postgres real, que este rol é EXATAMENTE o
 * que a consulta devolve. */
const ROL_DA_16A = [
  "controle: funcoes de public visiveis a este papel",
  "cupom__vaga_volta_em: EXECUTE para PUBLIC, anon, authenticated e service_role",
  "cupom__vaga_volta_em: assinatura",
  "cupom__vaga_volta_em: corpo (sha256)",
  "cupom__vaga_volta_em: forma",
  "cupom__vaga_volta_em: sobrecargas",
  "dependencia devolver_uso_cupom(uuid): existe",
  "devolver_cupons_de_pedidos_mortos: EXECUTE",
  "devolver_cupons_de_pedidos_mortos: corpo (sha256)",
  "devolver_cupons_de_pedidos_mortos: forma",
  "devolver_cupons_de_pedidos_mortos: sobrecargas",
  "donos da varredura e da RPC: EXECUTE no auxiliar",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: condicao WHEN",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: existe em marketplace_orders",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: funcao executada",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: habilitado",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: momento e evento",
  "job devolver-cupons-de-pedidos-mortos: agendado a cada 15 min e ativo",
  "pedido__foto_da_cobranca_ao_cancelar: EXECUTE para PUBLIC, anon, authenticated e service_role",
  "pedido__foto_da_cobranca_ao_cancelar: corpo (sha256)",
  "pedido__foto_da_cobranca_ao_cancelar: forma",
  "pedido__foto_da_cobranca_ao_cancelar: sobrecargas",
  "pedido_cobranca_ao_cancelar: chave estrangeira",
  "pedido_cobranca_ao_cancelar: chave primaria",
  "pedido_cobranca_ao_cancelar: colunas (nome, tipo, NOT NULL, default)",
  "pedido_cobranca_ao_cancelar: politicas",
  "pedido_cobranca_ao_cancelar: privilegios de PUBLIC, anon, authenticated e service_role",
  "pedido_cobranca_ao_cancelar: seguranca por linha (RLS) ligada",
  "vaga_do_cupom_presa: EXECUTE",
  "vaga_do_cupom_presa: corpo (sha256)",
  "vaga_do_cupom_presa: forma",
  "vaga_do_cupom_presa: sobrecargas",
];
/** O rol da 16b (a consulta de AUSÊNCIA do lote das migrations 20261209000000 e 20261210000000,
 * `ausenciaConfirmadaPor`): as 14 linhas que
 * scripts/publicacao/consultas/16b-antes-pix-anulado-foto-ausente.sql devolve — o que os pré-voos das
 * duas migrations exigem (colunas de marketplace_orders, o auxiliar de 9 parâmetros, a RPC e a varredura
 * com os corpos das 20261205/20261206 e UMA sobrecarga cada, a função `devolver_uso_cupom`, o job de
 * 15 em 15 minutos ativo) e a AUSÊNCIA de tudo que a 20261209000000 cria (tabela, função e gatilho da foto), lidos ANTES
 * de aplicar. Como a 10b/11b/12b/15b, o "antes" aqui é a ausência dos objetos novos.
 * tests/banco/cupom-pix-anulado-portao-viva.cjs prova, num Postgres real, que este rol é EXATAMENTE o
 * que a consulta devolve. */
const ROL_DA_16B = [
  "controle: funcoes de public visiveis a este papel",
  "cupom__vaga_volta_em: assinatura",
  "cupom__vaga_volta_em: corpo e o da 20261206000000 (sha256)",
  "cupom__vaga_volta_em: sobrecargas",
  "dependencia devolver_uso_cupom(uuid): existe",
  "devolver_cupons_de_pedidos_mortos: corpo e o da 20261206000000 (sha256)",
  "devolver_cupons_de_pedidos_mortos: sobrecargas",
  "gatilho tr_pedido_foto_da_cobranca_ao_cancelar: ausente em marketplace_orders",
  "job devolver-cupons-de-pedidos-mortos: agendado a cada 15 min e ativo",
  "marketplace_orders: colunas que o gatilho e as funcoes leem",
  "pedido__foto_da_cobranca_ao_cancelar: funcao",
  "pedido_cobranca_ao_cancelar: tabela",
  "vaga_do_cupom_presa: corpo e o da 20261205000000 (sha256)",
  "vaga_do_cupom_presa: sobrecargas",
];
/** O rol da 17a (a prova de objetos do lote das migrations 20261212000000, 20261213000000 e
 * 20261214000000, o estoque do painel segue UMA regra: cada uma só troca o CORPO de UMA função): as 14
 * linhas que scripts/publicacao/consultas/17a-conferir-estoque-do-painel-aplicado.sql devolve, cada uma
 * UMA vez, as mesmas em qualquer estado do banco (função ausente vira `AUSENTE` na própria linha, nunca
 * some uma linha) — por função (`get_admin_analytics_v2`, `get_admin_products_paged`, `painel_inicio`)
 * sobrecargas, forma, corpo e EXECUTE, mais o controle e as colunas. Como a 10a/11a/12a/14a/15a/16a, NÃO
 * serve de pré-checagem de ledger (o lote não tem backfill: é de apply normal): o portão a lê como
 * `consulta` do lote e só a aceita como POSITIVA ou NEGATIVA com ` rol=ok`.
 * tests/banco/estoque-do-painel-portao-viva.cjs prova, num Postgres real, que este rol é EXATAMENTE o
 * que a consulta devolve. */
const ROL_DA_17A = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: EXECUTE",
  "get_admin_analytics_v2: corpo e o da 20261214000000 (sha256)",
  "get_admin_analytics_v2: forma",
  "get_admin_analytics_v2: sobrecargas",
  "get_admin_products_paged: EXECUTE",
  "get_admin_products_paged: corpo e o da 20261213000000 (sha256)",
  "get_admin_products_paged: forma",
  "get_admin_products_paged: sobrecargas",
  "painel_inicio: EXECUTE",
  "painel_inicio: corpo e o da 20261212000000 (sha256)",
  "painel_inicio: forma",
  "painel_inicio: sobrecargas",
  "produtos e product_variants: colunas que os corpos novos leem",
];
/** O rol da 17b (a consulta de AUSÊNCIA do lote das migrations 20261212000000, 20261213000000 e
 * 20261214000000, o estoque do painel segue UMA regra; `ausenciaConfirmadaPor`): as 11 linhas que
 * scripts/publicacao/consultas/17b-antes-estoque-do-painel-corpos-vigentes.sql devolve — o que os
 * pré-voos das três migrations exigem (o corpo VIGENTE de antes de `get_admin_analytics_v2` e
 * `painel_inicio`, o da 20261199000000, e de `get_admin_products_paged`, o da baseline; UMA sobrecarga
 * cada), o EXECUTE que o CREATE OR REPLACE preserva (só authenticated) e as colunas de `produtos` e
 * `product_variants` que os trechos novos leem, lidos ANTES de aplicar. Ao contrário da 10b/11b/12b/15b/16b,
 * o "antes" aqui não é a ausência de objeto novo: é o corpo velho de cada função (o lote só troca corpos).
 * tests/banco/estoque-do-painel-portao-viva.cjs prova, num Postgres real, que este rol é EXATAMENTE o
 * que a consulta devolve. */
const ROL_DA_17B = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: EXECUTE",
  "get_admin_analytics_v2: corpo e o da 20261199000000 (sha256)",
  "get_admin_analytics_v2: sobrecargas",
  "get_admin_products_paged: EXECUTE",
  "get_admin_products_paged: corpo e o da 20260806000000 (sha256)",
  "get_admin_products_paged: sobrecargas",
  "painel_inicio: EXECUTE",
  "painel_inicio: corpo e o da 20261199000000 (sha256)",
  "painel_inicio: sobrecargas",
  "produtos e product_variants: colunas que os corpos novos leem",
];
/** O rol da 19a (a prova de objetos do lote da migration 20261215000000, a politica de devolucao nao
 * mostra quem a editou — achado L): as 9 linhas que
 * scripts/publicacao/consultas/19a-conferir-politica-devolucao-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (tabela ausente vira `AUSENTE` na propria linha, papel inexistente vira
 * `papel ausente`, nunca some uma linha): o controle (16 colunas), a RLS com a politica publica de SELECT,
 * `service_role` com SELECT da tabela inteira e, para `anon` e `authenticated`, SEM SELECT da tabela
 * inteira, SEM SELECT em `updated_by` e 15 de 16 colunas legiveis. Como a 10a/11a/12a/14a/15a/16a/17a, NAO
 * serve de pre-checagem de ledger (o lote nao tem backfill): o portao a le como `consulta` do lote e so a
 * aceita como POSITIVA ou NEGATIVA com ` rol=ok`.
 * tests/banco/politica-devolucao-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_19A = [
  "anon: SELECT da tabela inteira",
  "anon: SELECT em updated_by",
  "anon: colunas legiveis",
  "authenticated: SELECT da tabela inteira",
  "authenticated: SELECT em updated_by",
  "authenticated: colunas legiveis",
  "controle: colunas de politica_devolucao visiveis a este papel",
  "politica_devolucao: RLS ligada com a politica publica de SELECT",
  "service_role: SELECT da tabela inteira",
];
/** O rol da 19b (a consulta de AUSENCIA do lote da migration 20261215000000; `ausenciaConfirmadaPor`): as 9
 * linhas que scripts/publicacao/consultas/19b-antes-politica-devolucao-grant-de-tabela.sql devolve, os MESMOS
 * itens da 19a com o esperado de ANTES — `anon` e `authenticated` com SELECT da tabela inteira, com SELECT em
 * `updated_by` e 16 de 16 colunas legiveis. Uma loja que ja tem a migration reprova aqui de proposito.
 * tests/banco/politica-devolucao-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_19B = [
  "anon: SELECT da tabela inteira",
  "anon: SELECT em updated_by",
  "anon: colunas legiveis",
  "authenticated: SELECT da tabela inteira",
  "authenticated: SELECT em updated_by",
  "authenticated: colunas legiveis",
  "controle: colunas de politica_devolucao visiveis a este papel",
  "politica_devolucao: RLS ligada com a politica publica de SELECT",
  "service_role: SELECT da tabela inteira",
];

/** O rol da 20a (a prova de objetos do lote da migration 20261216000000, o cliente apaga a foto de
 * devolucao que nao usou): as 6 linhas que
 * scripts/publicacao/consultas/20a-conferir-fotos-da-devolucao-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (politica ausente vira `AUSENTE` na propria linha, nunca some uma
 * linha): o controle do catalogo, a politica de DELETE do cliente (uma), so para `authenticated`, com as
 * pecas que a fazem segura (bucket, pasta do cliente, foto fora de uso), nenhuma outra politica de DELETE/ALL
 * alcancando o bucket, e as politicas de INSERT e SELECT do cliente no lugar. Como a 10a/11a/12a/14a/15a/16a/17a/19a, NAO serve de pre-checagem de ledger (o lote
 * nao tem backfill): o portao a le como `consulta` do lote e so a aceita como POSITIVA ou NEGATIVA com
 * ` rol=ok`. tests/banco/fotos-da-devolucao-portao-viva.cjs prova, num Postgres real, que este rol e
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_20A = [
  "controle: politicas de storage.objects visiveis a este papel",
  "devolucoes: DELETE so no bucket, na pasta do cliente e fora da foto em uso",
  "devolucoes: DELETE so para authenticated",
  "devolucoes: INSERT e SELECT do cliente seguem no lugar",
  "devolucoes: nenhuma outra politica DELETE/ALL alcanca o bucket",
  "devolucoes: politicas de DELETE do cliente",
];
/** O rol da 20b (a consulta de AUSENCIA do lote da migration 20261216000000; `ausenciaConfirmadaPor`): as 6
 * linhas que scripts/publicacao/consultas/20b-antes-fotos-da-devolucao-sem-delete.sql devolve, os MESMOS
 * itens da 20a com o esperado de ANTES (nenhuma politica de DELETE do cliente; INSERT e SELECT presentes).
 * Uma loja que ja tem a politica reprova aqui de proposito. tests/banco/fotos-da-devolucao-portao-viva.cjs
 * prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_20B = [
  "controle: politicas de storage.objects visiveis a este papel",
  "devolucoes: DELETE so no bucket, na pasta do cliente e fora da foto em uso",
  "devolucoes: DELETE so para authenticated",
  "devolucoes: INSERT e SELECT do cliente seguem no lugar",
  "devolucoes: nenhuma outra politica DELETE/ALL alcanca o bucket",
  "devolucoes: politicas de DELETE do cliente",
];
/** O rol da 21a (a prova de objetos do lote da migration 20261217000000, o e-mail da loja tem teto e o
 * codigo do convidado nao se queima): as 14 linhas que
 * scripts/publicacao/consultas/21a-conferir-teto-de-email-aplicado.sql devolve, cada uma UMA vez, as mesmas
 * em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha, nunca some uma linha): o
 * controle do catalogo, corpo (sha256) e EXECUTE das seis funcoes do lote e a tabela de contadores com RLS e
 * sem privilegio para anon/authenticated. Como a 17a/19a/20a, NAO serve de pre-checagem de ledger (o lote
 * nao tem backfill): o portao a le como `consulta` do lote e so a aceita como POSITIVA ou NEGATIVA com
 * ` rol=ok`. tests/banco/teto-de-email-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE
 * o que a consulta devolve. */
const ROL_DA_21A = [
  "chave_do_destinatario: EXECUTE",
  "chave_do_destinatario: corpo e o da 20261217000000 (sha256)",
  "controle: funcoes de public visiveis a este papel",
  "email_da_loja_contadores: RLS ligada e nada para anon/authenticated",
  "generate_order_otp_v2: EXECUTE",
  "generate_order_otp_v2: corpo e o da 20261217000000 (sha256)",
  "get_orders_by_otp_v1: EXECUTE",
  "get_orders_by_otp_v1: corpo e o da 20261217000000 (sha256)",
  "get_orders_by_otp_v2: EXECUTE",
  "get_orders_by_otp_v2: corpo e o da 20261217000000 (sha256)",
  "reivindicar_email_de_confirmacao: EXECUTE",
  "reivindicar_email_de_confirmacao: corpo e o da 20261217000000 (sha256)",
  "reservar_vaga_de_email: EXECUTE",
  "reservar_vaga_de_email: corpo e o da 20261217000000 (sha256)",
];
/** O rol da 21b (a consulta de AUSENCIA do lote da migration 20261217000000; `ausenciaConfirmadaPor`): as 8
 * linhas que scripts/publicacao/consultas/21b-antes-teto-de-email-corpos-vigentes.sql devolve — como na 17b,
 * o "antes" e o corpo VIGENTE das tres funcoes que o lote troca (com o EXECUTE de sempre) e as colunas que
 * os corpos novos leem. Uma loja que ja tem a migration reprova aqui de proposito.
 * tests/banco/teto-de-email-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_21B = [
  "controle: funcoes de public visiveis a este papel",
  "generate_order_otp_v2: EXECUTE",
  "generate_order_otp_v2: corpo e o da 20260820000000 (sha256)",
  "get_orders_by_otp_v1: EXECUTE",
  "get_orders_by_otp_v1: corpo e o da 20261181000000 (sha256)",
  "pedidos, codigos e contas: colunas que os corpos novos leem",
  "reivindicar_email_de_confirmacao: EXECUTE",
  "reivindicar_email_de_confirmacao: corpo e o da 20260821000000 (sha256)",
];
/** O rol da 22a (a prova de objetos do lote 20261218000000 + 20261218000100 + 20261219000000, as
 * portas pequenas do banco): as 15 linhas que
 * scripts/publicacao/consultas/22a-conferir-portas-do-banco-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha): a politica de
 * public_profiles so para authenticated com a condicao do lote, o gatilho do teto da imagem do perfil
 * (definicao, corpo sha256 e EXECUTE fechado), o EXECUTE da contagem do push, a view do painel sem nada
 * para PUBLIC/anon, configuracoes e codigos sem nada para PUBLIC/anon/authenticated com a service_role
 * intacta, e anon/authenticated fora dos papeis predefinidos de leitura/escrita. Como a 21a, NAO serve
 * de pre-checagem de ledger (o lote nao tem backfill). tests/banco/portas-do-banco-portao-viva.cjs prova,
 * num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_22A = [
  "anon e authenticated: fora de pg_read_all_data e pg_write_all_data",
  "app_settings e otp_verifications: service_role le e grava",
  "app_settings: RLS ligada e nada para PUBLIC/anon/authenticated",
  "controle: funcoes de public visiveis a este papel",
  "get_segmented_push_count: EXECUTE",
  "get_segmented_push_count: corpo e o vigente (md5)",
  "otp_verifications: RLS ligada e nada para PUBLIC/anon/authenticated",
  "perfil_recusa_imagem_grande: EXECUTE fechado e sem SECURITY DEFINER",
  "perfil_recusa_imagem_grande: corpo e o da 20261218000000 (sha256)",
  "profiles: gatilho do teto da imagem ligado e com a definicao da 20261218000000",
  "public_profiles: RLS ligada",
  "public_profiles: condicao da politica e a da 20261219000000 (md5)",
  "public_profiles: politicas",
  "vw_produtos_admin: authenticated le e grava",
  "vw_produtos_admin: nada para PUBLIC/anon",
];
/** O rol da 22b (a consulta de AUSENCIA do lote das portas pequenas do banco; `ausenciaConfirmadaPor`):
 * as 11 linhas que scripts/publicacao/consultas/22b-antes-portas-do-banco-estado-vigente.sql devolve — o
 * estado VIGENTE medido nas duas lojas (a politica USING (true) para PUBLIC, sem o gatilho, a contagem do
 * push aberta e a view lida pelo anon), a porta rls_admin_atual() e as colunas que o lote le. SEM linha
 * de configuracoes e codigos: numa loja ja fechada o "antes" delas ja e o "depois". Uma loja que ja tem
 * o lote reprova aqui de proposito. tests/banco/portas-do-banco-portao-viva.cjs prova, num Postgres
 * real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_22B = [
  "controle: funcoes de public visiveis a este papel",
  "get_segmented_push_count: EXECUTE",
  "get_segmented_push_count: corpo e o da 20261199000000 (md5)",
  "perfil_recusa_imagem_grande: funcao",
  "perfis, avaliacoes e perguntas: colunas que o lote le",
  "profiles: gatilho do teto da imagem",
  "public_profiles: RLS ligada",
  "public_profiles: condicao da politica e a do baseline",
  "public_profiles: politicas",
  "rls_admin_atual: corpo da 20261197000000 (md5) e EXECUTE",
  "vw_produtos_admin: anon le",
];
/** O rol da 23a (a prova de objetos do lote 20261220000000, a consulta antiga de pedido por codigo
 * fecha para o visitante): as 5 linhas que
 * scripts/publicacao/consultas/23a-conferir-consulta-antiga-de-pedido-fechada.sql devolve, cada uma UMA
 * vez, as mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o corpo
 * e o EXECUTE da get_orders_by_otp_v1 (FECHADA para anon e authenticated, service_role sim) e da
 * get_orders_by_otp_v2 (ABERTA). tests/banco/consulta-antiga-de-pedido-portao-viva.cjs prova, num
 * Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_23A = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v1: corpo e o da 20261217000000 (md5)",
  "get_orders_by_otp_v1: EXECUTE fechado para anon e authenticated",
  "get_orders_by_otp_v2: corpo e o da 20261217000000 (md5)",
  "get_orders_by_otp_v2: EXECUTE aberto para anon e authenticated",
];
/** O rol da 23b (a consulta de AUSENCIA do lote da consulta antiga de pedido; `ausenciaConfirmadaPor`):
 * as 5 linhas que scripts/publicacao/consultas/23b-antes-consulta-antiga-de-pedido-aberta.sql devolve — a
 * base de antes: a 20261217000000 aplicada (corpos), a v1 ABERTA como sempre e a v2 aberta. Uma loja que
 * ja tem o corte reprova aqui de proposito, na linha de EXECUTE da v1. */
const ROL_DA_23B = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v1: corpo e o da 20261217000000 (md5)",
  "get_orders_by_otp_v1: EXECUTE aberto para anon e authenticated",
  "get_orders_by_otp_v2: corpo e o da 20261217000000 (md5)",
  "get_orders_by_otp_v2: EXECUTE aberto para anon e authenticated",
];
/** O rol da 24a (a prova de objetos do lote 20261221000000, a media de avaliacoes e o voto "util" fecham
 * para o visitante): as 3 linhas que
 * scripts/publicacao/consultas/24a-conferir-avaliacoes-fechadas-ao-visitante.sql devolve, cada uma UMA
 * vez, as mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o EXECUTE
 * de get_reviews_metrics e de increment_helpful FECHADO para anon (authenticated e service_role sim, PUBLIC
 * nao). tests/banco/avaliacoes-fechadas-ao-visitante-portao-viva.cjs prova, num Postgres real, que este
 * rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_24A = [
  "controle: funcoes de public visiveis a este papel",
  "get_reviews_metrics: EXECUTE fechado para anon (authenticated e service_role sim)",
  "increment_helpful: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 24b (a consulta de AUSENCIA do lote das avaliacoes fechadas ao visitante;
 * `ausenciaConfirmadaPor`): as 3 linhas que
 * scripts/publicacao/consultas/24b-antes-avaliacoes-abertas-ao-visitante.sql devolve — a base de antes:
 * as duas funcoes ABERTAS a anon e authenticated (PUBLIC nao). Uma loja que ja tem o corte reprova aqui
 * de proposito, nas linhas de EXECUTE. */
const ROL_DA_24B = [
  "controle: funcoes de public visiveis a este papel",
  "get_reviews_metrics: EXECUTE aberto para anon e authenticated",
  "increment_helpful: EXECUTE aberto para anon e authenticated",
];
/** O rol da 25a (a prova de objetos do lote 20261222000000, a media de avaliacoes so responde ao
 * administrador): as 5 linhas que scripts/publicacao/consultas/25a-conferir-media-de-avaliacoes-so-admin.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria
 * linha): o corpo vivo e o NOVO (md5), ele exige is_admin() antes de ler as avaliacoes, os atributos de
 * sempre e o EXECUTE seguem FECHADOS ao visitante. tests/banco/media-de-avaliacoes-so-admin-portao-viva.cjs
 * prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_25A = [
  "controle: funcoes de public visiveis a este papel",
  "get_reviews_metrics: corpo e o da 20261222000000, com a guarda de admin (md5)",
  "get_reviews_metrics: o corpo exige is_admin() antes de ler as avaliacoes",
  "get_reviews_metrics: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "get_reviews_metrics: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 25b (a consulta de AUSENCIA do lote da media de avaliacoes so-admin; `ausenciaConfirmadaPor`):
 * as 4 linhas que scripts/publicacao/consultas/25b-antes-media-de-avaliacoes-sem-guarda.sql devolve — a base
 * de antes: o corpo e o da baseline (md5), sem a guarda, com os atributos de sempre. NAO mede a ACL (e' da 24a).
 * Uma loja que ja tem a guarda reprova aqui de proposito, nas linhas do corpo. */
const ROL_DA_25B = [
  "controle: funcoes de public visiveis a este papel",
  "get_reviews_metrics: corpo e o da baseline, sem a guarda de admin (md5)",
  "get_reviews_metrics: o corpo ainda NAO exige is_admin()",
  "get_reviews_metrics: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
];
/** O rol da 26a (a prova de objetos do lote 20261223000000, o voto util so vale em avaliacao que o publico
 * ve): as 5 linhas que scripts/publicacao/consultas/26a-conferir-voto-util-so-em-avaliacao-publica.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria
 * linha): o corpo vivo e o NOVO (md5), ele exige avaliacao publicada antes de gravar o voto, os atributos de
 * sempre e o EXECUTE seguem FECHADOS ao visitante.
 * tests/banco/voto-util-so-em-avaliacao-publica-portao-viva.cjs prova, num Postgres real, que este rol e
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_26A = [
  "controle: funcoes de public visiveis a este papel",
  "increment_helpful: corpo e o da 20261223000000, com a guarda de status (md5)",
  "increment_helpful: o corpo exige avaliacao publicada antes de gravar o voto",
  "increment_helpful: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "increment_helpful: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 26b (a consulta de AUSENCIA do lote do voto util; `ausenciaConfirmadaPor`): as 4 linhas que
 * scripts/publicacao/consultas/26b-antes-voto-util-sem-guarda-de-status.sql devolve — a base de antes: o corpo
 * e o da 20261050000000 (md5), sem a guarda de status, com os atributos de sempre. NAO mede a ACL (e' da 24a).
 * Uma loja que ja tem a guarda reprova aqui de proposito, nas linhas do corpo. */
const ROL_DA_26B = [
  "controle: funcoes de public visiveis a este papel",
  "increment_helpful: corpo e o da 20261050000000, sem a guarda de status (md5)",
  "increment_helpful: o corpo ainda NAO exige avaliacao publicada",
  "increment_helpful: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
];
/** O rol da 27a (a prova de objetos do lote 20261224000000, a avaliacao nasce sem a resposta da loja): as 6 linhas que
 * scripts/publicacao/consultas/27a-conferir-avaliacao-nasce-sem-resposta-da-loja.sql devolve, cada uma UMA vez, as mesmas
 * em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha): a funcao do gatilho tem o corpo da
 * migration (md5) e limpa as quatro colunas so fora do administrador, tem os atributos de sempre e esta FECHADA a
 * PUBLIC/anon/authenticated/service_role; e o gatilho existe (BEFORE INSERT por linha em public.reviews, ligado).
 * tests/banco/avaliacao-nasce-sem-resposta-da-loja-portao-viva.cjs prova, num Postgres real, que este rol e
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_27A = [
  "controle: funcoes de public visiveis a este papel",
  "avaliacao_nasce_sem_a_resposta_da_loja: corpo e o da 20261224000000 (md5)",
  "avaliacao_nasce_sem_a_resposta_da_loja: o corpo limpa as quatro colunas, so fora do administrador e da sessao direta",
  "avaliacao_nasce_sem_a_resposta_da_loja: atributos de sempre (SECURITY DEFINER, VOLATILE, retorna trigger, search_path=public)",
  "avaliacao_nasce_sem_a_resposta_da_loja: EXECUTE fechado a PUBLIC, anon, authenticated e service_role",
  "tr_avaliacao_nasce_sem_a_resposta_da_loja: BEFORE INSERT por linha em public.reviews, ligado, sem WHEN, chamando a funcao",
];
/** O rol da 27b (a consulta de AUSENCIA do lote da avaliacao sem resposta; `ausenciaConfirmadaPor`): as 6 linhas que
 * scripts/publicacao/consultas/27b-antes-avaliacao-aceita-resposta-forjada.sql devolve — a base de antes: a funcao e o
 * gatilho ainda nao existem e as pecas de que o apply depende (as quatro colunas, rls_admin_atual, o gatilho irmao do
 * selo) estao de pe. Uma loja que ja tem a funcao ou o gatilho reprova aqui de proposito. */
const ROL_DA_27B = [
  "controle: funcoes de public visiveis a este papel",
  "avaliacao_nasce_sem_a_resposta_da_loja: a funcao ainda NAO existe",
  "tr_avaliacao_nasce_sem_a_resposta_da_loja: o gatilho ainda NAO existe",
  "reviews: as quatro colunas que o gatilho reescreve, com os tipos de sempre",
  "rls_admin_atual(): existe e devolve boolean (20261197000000)",
  "tr_avaliacao_nasce_verificada: o gatilho irmao do selo (AFTER INSERT por linha em reviews) esta de pe",
];
/** O rol da 30a (a prova de objetos do lote 20261227000000 + 20261228000000, os numeros do painel: a taxa de
 * devolucao do CRM fala da mesma turma de vendas e o "Hoje" compara ate a mesma hora): as 9 linhas que
 * scripts/publicacao/consultas/30a-conferir-numeros-do-painel-aplicado.sql devolve, cada uma UMA vez, as mesmas
 * em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): para cada uma das duas funcoes
 * (crm_visao e painel_inicio), o corpo vivo e o NOVO (md5), ele traz o corte na mesma hora, os atributos de
 * sempre e o EXECUTE segue FECHADO ao visitante.
 * tests/banco/numeros-do-painel-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_30A = [
  "controle: funcoes de public visiveis a este papel",
  "crm_visao: corpo e o da 20261227000000, com a taxa da turma e o corte na mesma hora (md5)",
  "crm_visao: o corpo traz a turma de vendas e o corte na mesma hora",
  "crm_visao: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
  "crm_visao: EXECUTE fechado para anon (authenticated e service_role sim)",
  "painel_inicio: corpo e o da 20261228000000, com a semana passada cortada na mesma hora (md5)",
  "painel_inicio: o corpo traz o corte na mesma hora",
  "painel_inicio: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
  "painel_inicio: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 30b (a consulta de AUSENCIA do lote dos numeros do painel; `ausenciaConfirmadaPor`): as 7 linhas
 * que scripts/publicacao/consultas/30b-antes-numeros-do-painel-corpos-vigentes.sql devolve - a base de antes:
 * crm_visao com o corpo da 20261199000000 e painel_inicio com o da 20261212000000 (md5), sem o corte na mesma
 * hora, com os atributos de sempre. NAO mede a ACL. Uma loja que ja tem um dos cortes reprova aqui de
 * proposito, nas linhas do corpo e do marcador daquela funcao. */
const ROL_DA_30B = [
  "controle: funcoes de public visiveis a este papel",
  "crm_visao: corpo e o da 20261199000000, sem o corte na mesma hora (md5)",
  "crm_visao: o corpo ainda NAO corta o anterior na mesma hora",
  "crm_visao: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
  "painel_inicio: corpo e o da 20261212000000, sem o corte na mesma hora (md5)",
  "painel_inicio: o corpo ainda NAO corta a semana passada na mesma hora",
  "painel_inicio: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
];
/** O rol da 33a (a prova de objetos do lote 20261232000000, a grade do CRM mede a recencia do mesmo instante da lista):
 * as 5 linhas que scripts/publicacao/consultas/33a-conferir-grade-do-crm-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o corpo vivo de crm_visao e o
 * NOVO (md5), ele mede o periodo ate agora (LEAST da meia-noite de amanha com now()), os atributos de sempre e o
 * EXECUTE segue FECHADO ao visitante.
 * tests/banco/a-grade-do-crm-mede-a-recencia-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que
 * a consulta devolve. */
const ROL_DA_33A = [
  "controle: funcoes de public visiveis a este papel",
  "crm_visao: corpo e o da 20261232000000, com a ancora de agora (md5)",
  "crm_visao: o corpo mede o periodo ate agora (LEAST da meia-noite de amanha com now())",
  "crm_visao: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
  "crm_visao: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 33b (a consulta de AUSENCIA do lote da grade do CRM; `ausenciaConfirmadaPor`): as 4 linhas que
 * scripts/publicacao/consultas/33b-antes-grade-do-crm-corpo-vigente.sql devolve - a base de antes: crm_visao com o
 * corpo da 20261227000000 (md5), sem a ancora de agora, com os atributos de sempre. NAO mede a ACL. Uma loja que ja
 * tem a ancora de agora (ou que ainda esta no corpo da 20261199000000, sem a 27) reprova aqui de proposito, nas
 * linhas do corpo e do marcador. */
const ROL_DA_33B = [
  "controle: funcoes de public visiveis a este papel",
  "crm_visao: corpo e o da 20261227000000, sem a ancora de agora (md5)",
  "crm_visao: o corpo ainda NAO mede o periodo ate agora",
  "crm_visao: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
];
/** O rol da 31a (a prova de objetos do lote 20261229000000, o endereco da compra fica no pedido): as 9 linhas que
 * scripts/publicacao/consultas/31a-conferir-endereco-da-compra-fica-no-pedido.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o corpo vivo de create_
 * marketplace_order_v23 e v24 e o NOVO (md5), cada um copia o endereco da conta antes de gravar o pedido, os
 * atributos de sempre e o EXECUTE de sempre (PUBLIC nao; anon, authenticated e service_role sim).
 * tests/banco/endereco-no-pedido-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_31A = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo e o da 20261229000000, com a copia do endereco (md5)",
  "create_marketplace_order_v24: corpo e o da 20261229000000, com a copia do endereco (md5)",
  "create_marketplace_order_v23: o corpo copia o endereco da conta antes de gravar o pedido",
  "create_marketplace_order_v24: o corpo copia o endereco da conta antes de gravar o pedido",
  "create_marketplace_order_v23: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "create_marketplace_order_v24: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "create_marketplace_order_v23: EXECUTE de sempre (anon, authenticated e service_role sim; PUBLIC nao)",
  "create_marketplace_order_v24: EXECUTE de sempre (anon, authenticated e service_role sim; PUBLIC nao)",
];
/** O rol da 31b (a consulta de AUSENCIA do lote do endereco da compra; `ausenciaConfirmadaPor`): as 7 linhas que
 * scripts/publicacao/consultas/31b-antes-endereco-da-compra-so-no-ponteiro.sql devolve — a base de antes: os dois
 * corpos sao os da 20261174000000 (md5), sem a copia do endereco, com os atributos de sempre. NAO mede a ACL (e' da
 * 31a). Uma loja que ja tem a copia reprova aqui de proposito, nas linhas dos corpos. */
const ROL_DA_31B = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo e o da 20261174000000, sem a copia do endereco (md5)",
  "create_marketplace_order_v24: corpo e o da 20261174000000, sem a copia do endereco (md5)",
  "create_marketplace_order_v23: o corpo ainda NAO copia o endereco da conta",
  "create_marketplace_order_v24: o corpo ainda NAO copia o endereco da conta",
  "create_marketplace_order_v23: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "create_marketplace_order_v24: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
];
/** O rol da 28a (a prova de objetos do lote 20261225000000, o reembolso da devolucao so e' "liberado" quando o
 * dinheiro sai): as 8 linhas que scripts/publicacao/consultas/28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria
 * linha): os tres corpos vivos sao os NOVOS (md5), o aviso da conclusao segue o estado real do reembolso, os
 * atributos de sempre, o EXECUTE fechado e o gatilho novo de order_refunds ligado.
 * tests/banco/reembolso-da-devolucao-portao-viva.cjs prova, num Postgres real, que este rol e'
 * EXATAMENTE o que a consulta devolve. */
const ROL_DA_28A = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_avisa_o_cliente: corpo e o da 20261225000000, com o aviso pelo estado real do reembolso (md5)",
  "devolucao_avisa_o_cliente: o aviso da conclusao segue o estado real do reembolso",
  "devolucao__avisar_reembolso: corpo e o da 20261225000000 (md5)",
  "devolucao_avisa_reembolso_liberado: corpo e o da 20261225000000 (md5)",
  "as tres funcoes: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "as tres funcoes: EXECUTE fechado (PUBLIC, anon e authenticated nao; a auxiliar nem service_role)",
  "tr_order_refunds_avisa_reembolso_liberado: ligado so na virada para concluido (AFTER UPDATE OF status, WHEN)",
];
/** O rol da 28b (a consulta de AUSENCIA do lote do reembolso da devolucao; `ausenciaConfirmadaPor`): as 5 linhas
 * que scripts/publicacao/consultas/28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao.sql devolve — a
 * base de antes: o corpo de devolucao_avisa_o_cliente e' o da 20261175000000 (md5), que avisa "liberado" na
 * conclusao, com os atributos de sempre, e as duas funcoes novas e o gatilho novo ainda NAO existem. Uma loja
 * que ja tem a migration reprova aqui de proposito. */
const ROL_DA_28B = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_avisa_o_cliente: corpo e o da 20261175000000, que avisa liberado na conclusao (md5)",
  "devolucao_avisa_o_cliente: o aviso da conclusao ainda NAO le o estado real do reembolso",
  "devolucao_avisa_o_cliente: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "as duas funcoes novas e o gatilho de order_refunds ainda NAO existem",
];
/** O rol da 29a (a prova de objetos do lote 20261226000000, a reemissao do reembolso consulta o Mercado Pago antes
 * de pagar de novo): as 9 linhas que scripts/publicacao/consultas/29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria
 * linha): os tres corpos vivos sao os da migration (md5), os atributos de sempre, o EXECUTE como deve (as duas de
 * servidor so do service_role; a do lojista so do authenticated), a tabela de diagnostico so do servidor e a
 * reemissao decidindo pelo diagnostico e pela consulta do MP, com o ator conferido nas duas fontes.
 * tests/banco/reemissao-do-reembolso-portao-viva.cjs prova, num Postgres real, que este rol e' EXATAMENTE o que a
 * consulta devolve. */
const ROL_DA_29A = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_diagnostico_do_estorno: corpo e o da 20261226000000 (md5)",
  "reemitir_reembolso_da_devolucao: corpo e o da 20261226000000 (md5)",
  "admin_devolucao_reembolso_por_fora: corpo e o da 20261226000000 (md5)",
  "as tres funcoes: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "as duas funcoes de servidor: EXECUTE so do service_role (PUBLIC, anon e authenticated nao)",
  "admin_devolucao_reembolso_por_fora: EXECUTE so do authenticated (PUBLIC e anon nao)",
  "order_refund_diagnostico: so do servidor (RLS ligada, nenhuma policy, nenhum acesso de anon e authenticated)",
  "reemitir_reembolso_da_devolucao: decide pelo diagnostico e pela consulta do MP e confere o ator nas duas fontes",
];
/** O rol da 29b (a consulta de AUSENCIA do lote da reemissao do reembolso; `ausenciaConfirmadaPor`): as 5 linhas
 * que scripts/publicacao/consultas/29b-antes-reemissao-do-reembolso-base-conhecida.sql devolve — a base de antes:
 * as tres funcoes novas e a tabela ainda NAO existem e as tres funcoes que a migration chama (concluir_estorno,
 * pedido__saldo_a_estornar, devolucao__avisar_reembolso da 20261225000000) tem o corpo conhecido. Uma loja que ja
 * tem a migration, ou que ainda nao tem o lote 28, reprova aqui de proposito. */
const ROL_DA_29B = [
  "controle: funcoes de public visiveis a este papel",
  "as tres funcoes novas e a tabela order_refund_diagnostico ainda NAO existem",
  "concluir_estorno: corpo e o conhecido da 2026110000100 (md5)",
  "pedido__saldo_a_estornar: corpo e o da 20261198000000 (md5)",
  "devolucao__avisar_reembolso: corpo e o da 20261225000000 (md5; o lote 28 aplicado)",
];
/** O rol da 32a (a prova de objetos do lote 20261230000000 + 20261231000000, a busca de clientes: a tela Clientes, o balcao e o
 * cupom exclusivo acham pelo numero do WhatsApp; a aba Clientes do CRM ignora acento): as 9 linhas que
 * scripts/publicacao/consultas/32a-conferir-busca-de-clientes-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer
 * estado do banco (funcao ausente vira `AUSENTE` na propria linha): para cada uma das duas funcoes (get_admin_customers_paged e
 * crm_clientes), o corpo vivo e o NOVO (md5), ele traz a regra nova, os atributos de sempre e o EXECUTE segue FECHADO ao
 * visitante.
 * tests/banco/busca-de-clientes-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_32A = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_customers_paged: corpo e o da 20261230000000, com a busca por digitos do WhatsApp (md5)",
  "get_admin_customers_paged: o corpo traz os digitos do termo e o corte do 55",
  "get_admin_customers_paged: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, extensions)",
  "get_admin_customers_paged: EXECUTE fechado para anon (authenticated e service_role sim)",
  "crm_clientes: corpo e o da 20261231000000, com nome e e-mail sem acento (md5)",
  "crm_clientes: o corpo ignora o acento do nome",
  "crm_clientes: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
  "crm_clientes: EXECUTE fechado para anon (authenticated e service_role sim)",
];
/** O rol da 32b (a consulta de AUSENCIA do lote da busca de clientes; `ausenciaConfirmadaPor`): as 7 linhas que
 * scripts/publicacao/consultas/32b-antes-busca-de-clientes-corpos-vigentes.sql devolve - a base de antes: as duas funcoes com o
 * corpo da 20261199000000 (md5), sem a regra nova, com os atributos de sempre. NAO mede a ACL. Uma loja que ja tem uma das duas
 * reprova aqui de proposito, nas linhas do corpo e do marcador daquela funcao. */
const ROL_DA_32B = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_customers_paged: corpo e o da 20261199000000, sem a busca por digitos (md5)",
  "get_admin_customers_paged: o corpo ainda NAO calcula os digitos do termo",
  "get_admin_customers_paged: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, extensions)",
  "crm_clientes: corpo e o da 20261199000000, sem o acento ignorado (md5)",
  "crm_clientes: o corpo ainda NAO ignora o acento do nome",
  "crm_clientes: atributos de sempre (SECURITY DEFINER, STABLE, search_path=public)",
];
/** O rol da 35a (a prova de objetos da migration 20261234000000, o lucro so conta produto com custo: o grafico "Lucro acumulado" e
 * o "Top 5 produtos mais lucrativos" do CRM > Visao geral deixam de tratar produto sem custo como margem de 100%): as 6 linhas que
 * scripts/publicacao/consultas/35a-conferir-lucro-so-com-custo-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer estado
 * do banco (funcao ausente vira `AUSENTE` na propria linha): o controle, UMA so funcao, o corpo vivo e o NOVO (md5), ele traz a
 * regra nova, os atributos de sempre e o EXECUTE segue FECHADO ao visitante.
 * tests/banco/lucro-so-com-custo-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_35A = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: sobrecargas",
  "get_admin_analytics_v2: corpo e o da 20261234000000, com o lucro so de produto com custo (md5)",
  "get_admin_analytics_v2: o corpo so soma lucro de produto com custo e conta os sem custo",
  "get_admin_analytics_v2: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "get_admin_analytics_v2: EXECUTE fechado para anon (authenticated sim)",
];
/** O rol da 35b (a consulta de AUSENCIA do lote do lucro so com custo; `ausenciaConfirmadaPor`): as 5 linhas que
 * scripts/publicacao/consultas/35b-antes-lucro-so-com-custo-corpo-vigente.sql devolve - a base de antes: a funcao com o corpo da
 * 20261214000000 (md5), sem a regra nova, com os atributos de sempre. NAO mede a ACL. Uma loja que ja tem o corpo novo (ou ainda
 * esta no da 20261199000000) reprova aqui de proposito, nas linhas do corpo e do marcador. */
const ROL_DA_35B = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: sobrecargas",
  "get_admin_analytics_v2: corpo e o da 20261214000000, sem o lucro so de produto com custo (md5)",
  "get_admin_analytics_v2: o corpo ainda NAO conta os produtos sem custo",
  "get_admin_analytics_v2: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
];
/** O rol da 36a (a prova de objetos da migration 20261235000000, a venda repetida do balcao devolve a venda feita: a RPC do PDV
 * `registrar_venda_presencial` toma uma trava consultiva pela chave de idempotencia antes de conferir a chave): as 6 linhas que
 * scripts/publicacao/consultas/36a-conferir-venda-repetida-do-balcao-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer
 * estado do banco (funcao ausente vira `AUSENTE` na propria linha): o controle, UMA so funcao, o corpo vivo e o NOVO (md5), ele toma
 * a trava pela chave, os atributos de sempre e o EXECUTE so para authenticated (PUBLIC, anon e service_role sem).
 * A 249 EXATA preserva a trava e tambem e aceita; o item e o esperado historico ficam estaveis.
 * tests/banco/venda-balcao-mesma-chave-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_36A = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_venda_presencial: sobrecargas",
  "registrar_venda_presencial: corpo e o da 20261235000000, com a trava pela chave (md5)",
  "registrar_venda_presencial: o corpo toma a trava consultiva pela chave de idempotencia",
  "registrar_venda_presencial: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=pg_catalog, pg_temp)",
  "registrar_venda_presencial: EXECUTE so para authenticated (PUBLIC, anon e service_role sem)",
];
/** O rol da 36b (a consulta de AUSENCIA do lote da venda repetida do balcao; `ausenciaConfirmadaPor`): as 5 linhas que
 * scripts/publicacao/consultas/36b-antes-venda-repetida-do-balcao-corpo-vigente.sql devolve - a base de antes: a funcao com o corpo
 * da 20261199000000 (md5), sem a trava pela chave, com os atributos de sempre. NAO mede a ACL (o pre-voo da migration a confere).
 * Uma loja que ja tem o corpo novo (ou num corpo que ninguem mediu) reprova aqui de proposito, nas linhas do corpo e do marcador. */
const ROL_DA_36B = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_venda_presencial: sobrecargas",
  "registrar_venda_presencial: corpo e o da 20261199000000, sem a trava pela chave (md5)",
  "registrar_venda_presencial: o corpo ainda NAO toma a trava pela chave de idempotencia",
  "registrar_venda_presencial: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=pg_catalog, pg_temp)",
];
/** O rol da 37a (a prova de objetos da migration 20261236000000, a compra que da R$ 0,00 nao se paga pelo app: a
 * `create_marketplace_order_v24` recusa, antes de gravar o pedido, de baixar o estoque e de gastar a vaga do cupom, o pedido de
 * pagamento pelo app cujo total calculado pelo servidor e zero): as 6 linhas que
 * scripts/publicacao/consultas/37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado.sql devolve, cada uma UMA vez, as
 * mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o controle, UMA so funcao, o corpo vivo e o
 * NOVO (md5), ele traz a recusa, os atributos de sempre e o EXECUTE de sempre (anon, authenticated e service_role sim; PUBLIC nao).
 * tests/banco/a-compra-que-da-zero-reais-nao-se-paga-pelo-app-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE
 * o que a consulta devolve. */
const ROL_DA_37A = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v24: sobrecargas",
  "create_marketplace_order_v24: corpo e o da 20261236000000, com a recusa do total zero pelo app (md5)",
  "create_marketplace_order_v24: o corpo recusa o pedido pelo app cujo total do servidor e zero",
  "create_marketplace_order_v24: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "create_marketplace_order_v24: EXECUTE de sempre (anon, authenticated e service_role sim; PUBLIC nao)",
];
/** O rol da 37b (a consulta de AUSENCIA do lote da compra de zero reais; `ausenciaConfirmadaPor`): as 5 linhas que
 * scripts/publicacao/consultas/37b-antes-compra-de-zero-reais-nao-se-paga-pelo-app-corpo-vigente.sql devolve - a base de antes: a
 * funcao com o corpo da 20261229000000 (md5), sem a recusa, com os atributos de sempre. NAO mede a ACL (o pre-voo da migration a
 * confere). Uma loja que ja tem o corpo novo (ou num corpo que ninguem mediu, p.ex. ainda no da 20261174000000) reprova aqui de
 * proposito, nas linhas do corpo e do marcador. */
const ROL_DA_37B = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v24: sobrecargas",
  "create_marketplace_order_v24: corpo e o da 20261229000000, sem a recusa do total zero pelo app (md5)",
  "create_marketplace_order_v24: o corpo ainda NAO recusa o pedido pelo app cujo total do servidor e zero",
  "create_marketplace_order_v24: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
];
/** O rol da 39a (a prova de objetos da migration 20261238000000, a cliente pede a exclusao da conta e a correcao do e-mail; DADO DE
 * CLIENTE): as 19 linhas que scripts/publicacao/consultas/39a-conferir-pedidos-de-privacidade-aplicado.sql devolve, cada uma UMA
 * vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha): o controle, a tabela inteira (colunas,
 * constraints e a regra de cada CHECK, a chave sem cascata, os dois indices), a RLS ligada com as tres politicas e a expressao delas,
 * os privilegios (PUBLIC e anon nenhum; authenticated so le a tabela e so escreve as colunas do pedido; service_role le, grava e
 * decide, NAO apaga), a funcao do gatilho (uma sobrecarga, corpo por md5, atributos, EXECUTE fechado ao visitante) e o gatilho.
 * tests/banco/pedidos-de-privacidade-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_39A = [
  "controle: funcoes de public visiveis a este papel",
  "pedidos_de_privacidade: colunas (nome, tipo, NOT NULL, default)",
  "pedidos_de_privacidade: as 8 constraints pelo nome",
  "pedidos_de_privacidade: a regra de cada CHECK (tipo, situacao, e-mail, carimbo, observacao)",
  "pedidos_de_privacidade: chave user_id -> auth.users, sem cascata",
  "uq_pedidos_de_privacidade_um_aberto: unico parcial, um pedido aberto por cliente e tipo",
  "idx_pedidos_de_privacidade_situacao_criado: a lista do painel",
  "pedidos_de_privacidade: seguranca por linha (RLS)",
  "pedidos_de_privacidade: as tres politicas (nome, comando, papel), nenhuma de DELETE",
  "pedidos_de_privacidade: a expressao de cada politica (a cliente so o dela, o admin de agora)",
  "pedidos_de_privacidade: PUBLIC e anon sem nenhum privilegio (tabela ou coluna)",
  "pedidos_de_privacidade: authenticated, privilegios de tabela",
  "pedidos_de_privacidade: authenticated, colunas que escreve",
  "pedidos_de_privacidade: service_role le, grava e decide, e NAO apaga",
  "pedidos_de_privacidade__carimbar: sobrecargas",
  "pedidos_de_privacidade__carimbar: corpo e o da 20261238000000 (md5)",
  "pedidos_de_privacidade__carimbar: atributos (SECURITY INVOKER, VOLATILE, search_path=public, trigger)",
  "pedidos_de_privacidade__carimbar: EXECUTE fechado ao visitante (PUBLIC, anon, authenticated)",
  "tr_pedidos_de_privacidade_carimbar: o unico gatilho, BEFORE UPDATE por linha, ligado",
];
/** O rol da 39b (a consulta de AUSENCIA do lote dos pedidos de privacidade; `ausenciaConfirmadaPor`): as 9 linhas que
 * scripts/publicacao/consultas/39b-antes-pedidos-de-privacidade-objetos-ausentes.sql devolve - a base de antes: a tabela, os dois
 * indices, a funcao do gatilho e o gatilho AUSENTES; auth.users, auth.uid() e rls_admin_atual() presentes; e o papel `postgres`
 * (o que aplica) com REFERENCES em auth.users (a chave estrangeira do pedido). Uma loja que ja tem a migration (inteira ou pela
 * metade) reprova aqui de proposito: a migration NASCE o objeto e nao e reaplicavel. */
const ROL_DA_39B = [
  "controle: funcoes de public visiveis a este papel",
  "pedidos_de_privacidade: tabela ausente",
  "pedidos_de_privacidade: os dois indices ausentes",
  "pedidos_de_privacidade__carimbar: funcao ausente (qualquer sobrecarga)",
  "tr_pedidos_de_privacidade_carimbar: gatilho ausente (em qualquer tabela)",
  "dependencia auth.users: existe",
  "dependencia auth.uid(): existe",
  "dependencia public.rls_admin_atual(): existe",
  "auth.users: o papel postgres (que aplica a migration) tem REFERENCES",
];
/** O rol da 40a (a prova de objetos da migration 20261239000000, a identidade legal da loja: razao social, CNPJ/CPF e e-mail de
 * atendimento, tres colunas novas e opcionais de store_config, lidas pela view v_store_config e gravadas por upsert_store_config): as 11
 * linhas que scripts/publicacao/consultas/40a-conferir-identidade-legal-da-loja-aplicado.sql devolve, cada uma UMA vez, as mesmas em
 * qualquer estado do banco (objeto ausente vira `AUSENTE` ou `nenhuma` na propria linha): o controle, UMA so funcao, o corpo vivo e o
 * NOVO (md5), os tres CASE no corpo, os atributos e o EXECUTE de sempre, as tres colunas (text, nulas, sem default), as tres CHECK de
 * forma, a view com as 45 colunas, as opcoes de sempre e o ACL de sempre (o que o rollback-manual so reproduz se for exatamente esse).
 * tests/banco/loja-declara-quem-e-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_40A = [
  "controle: funcoes de public visiveis a este papel",
  "upsert_store_config: sobrecargas",
  "upsert_store_config: corpo e o da 20261239000000, com razao social, documento e e-mail (md5)",
  "upsert_store_config: o corpo so grava razao social, documento e e-mail quando a chave vem no payload",
  "upsert_store_config: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "upsert_store_config: EXECUTE fechado para anon (authenticated sim)",
  "store_config: razao social, documento e e-mail sao text, nulos e sem default",
  "store_config: as tres CHECK de forma existem, validadas, cada uma na sua coluna",
  "v_store_config: as 45 colunas, as tres novas no fim",
  "v_store_config: opcoes de sempre (security_invoker=on)",
  "v_store_config: ACL de sempre (anon, authenticated e service_role com ALL, dono postgres, ninguem mais)",
];
/** O rol da 40b (a consulta de AUSENCIA do lote da identidade legal; `ausenciaConfirmadaPor`): as 10 linhas que
 * scripts/publicacao/consultas/40b-antes-identidade-legal-da-loja-base-vigente.sql devolve - a base de antes: a funcao com o corpo da
 * 20261199000000 (md5), sem os tres CASE novos, com os atributos de sempre; as tres colunas e as tres CHECK ainda ausentes; a view com
 * as 42 colunas, as opcoes de sempre e o ACL que o rollback-manual devolve (a FOTOGRAFIA do ACL vivo, antes do apply). NAO mede o EXECUTE
 * da funcao. Uma loja que ja tem a migration reprova aqui de proposito, nas linhas do corpo, do marcador, das colunas, das CHECK e da
 * lista de colunas da view. */
const ROL_DA_40B = [
  "controle: funcoes de public visiveis a este papel",
  "upsert_store_config: sobrecargas",
  "upsert_store_config: corpo e o da 20261199000000, sem razao social, documento e e-mail (md5)",
  "upsert_store_config: o corpo ainda NAO grava razao social, documento e e-mail",
  "upsert_store_config: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public)",
  "store_config: razao social, documento e e-mail ainda NAO existem",
  "store_config: as tres CHECK de forma ainda NAO existem",
  "v_store_config: as 42 colunas de sempre",
  "v_store_config: opcoes de sempre (security_invoker=on)",
  "v_store_config: ACL que o rollback devolve (anon, authenticated e service_role com ALL, dono postgres, ninguem mais)",
];
/** O rol da 41a (a prova de objetos da migration 20261240000000, a cliente e avisada quando a loja responde a pergunta dela:
 * `answer_question_atomic` cria UM aviso no sino `notificacoes` de quem perguntou e deixa de gravar a linha falsa em
 * `push_notifications_log`): as 10 linhas que scripts/publicacao/consultas/41a-conferir-pergunta-respondida-avisa-a-cliente-aplicado.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (funcao ausente vira `AUSENTE` na propria linha): o controle,
 * as DUAS sobrecargas e, em CADA uma, o corpo vivo e o NOVO (md5), ele avisa no sino e nao grava mais no log de push, os atributos
 * de sempre e o EXECUTE segue FECHADO ao visitante. `reply_review_atomic` NAO e medida (fica de fora da migration).
 * tests/banco/pergunta-respondida-avisa-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_41A = [
  "controle: funcoes de public visiveis a este papel",
  "answer_question_atomic: sobrecargas",
  "answer_question_atomic(uuid,text): corpo e o da 20261240000000, com o aviso no sino da cliente (md5)",
  "answer_question_atomic(uuid,text): o corpo avisa no sino e nao grava mais no log de push",
  "answer_question_atomic(uuid,text): atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, void)",
  "answer_question_atomic(uuid,text): EXECUTE fechado para anon (authenticated sim)",
  "answer_question_atomic(uuid,text,uuid): corpo e o da 20261240000000, com o aviso no sino da cliente (md5)",
  "answer_question_atomic(uuid,text,uuid): o corpo avisa no sino e nao grava mais no log de push",
  "answer_question_atomic(uuid,text,uuid): atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, void)",
  "answer_question_atomic(uuid,text,uuid): EXECUTE fechado para anon (authenticated sim)",
];
/** O rol da 41b (a consulta de AUSENCIA do lote da pergunta respondida; `ausenciaConfirmadaPor`): as 8 linhas que
 * scripts/publicacao/consultas/41b-antes-pergunta-respondida-corpos-vigentes.sql devolve - a base de antes: as DUAS sobrecargas, cada
 * uma com o corpo vigente (md5: o da 20261065000000 na de 2 argumentos, o da 20261064000000 na de 3), sem gravar no sino da cliente e
 * com os atributos de sempre. NAO mede a ACL. Uma loja que ja tem o aviso novo reprova aqui de proposito, nas linhas do corpo e do
 * marcador da funcao. */
const ROL_DA_41B = [
  "controle: funcoes de public visiveis a este papel",
  "answer_question_atomic: sobrecargas",
  "answer_question_atomic(uuid,text): corpo e o da 20261065000000, sem o aviso no sino da cliente (md5)",
  "answer_question_atomic(uuid,text): o corpo ainda NAO grava no sino da cliente",
  "answer_question_atomic(uuid,text): atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, void)",
  "answer_question_atomic(uuid,text,uuid): corpo e o da 20261064000000, sem o aviso no sino da cliente (md5)",
  "answer_question_atomic(uuid,text,uuid): o corpo ainda NAO grava no sino da cliente",
  "answer_question_atomic(uuid,text,uuid): atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, void)",
];
/** O rol da 43a (a prova de objetos da migration 20261241000000, o reembolso em duvida prende o saldo: a linha de
 * reembolso que PODE ter saido no Mercado Pago passa a segurar o saldo, por UMA regra so; duas saidas de 7 dias para a
 * lojista; a tela le um contrato unico): as 21 linhas que scripts/publicacao/consultas/43a-conferir-reembolso-em-duvida-aplicado.sql
 * devolve, cada uma UMA vez, as mesmas em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha): o controle,
 * o corpo NOVO (md5) das doze funcoes, os atributos delas, o EXECUTE de cada papel (as duas regras so do servidor, as tres portas
 * novas so do logado, a antiga admin_devolucao_reemitir_reembolso fechada), a tabela de marcas so do servidor e com as tres
 * colunas, o marcador de que o saldo desconta o em duvida e o de que as saidas dos 7 dias e o painel leem a MESMA espera.
 * tests/banco/reembolso-em-duvida-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_43A = [
  "controle: funcoes de public visiveis a este papel",
  "order_refund__pode_ter_saido: corpo e o da 20261241000000, a regra unica (md5)",
  "order_refund__liberavel_apos_espera: corpo e o da 20261241000000, a espera dos 7 dias (md5)",
  "pedido__saldo_a_estornar: corpo e o da 20261241000000, com o em duvida (md5)",
  "solicitar_estorno: corpo e o da 20261241000000, a conta pela funcao de saldo (md5)",
  "admin_devolucao_concluir: corpo e o da 20261241000000, o ramo do app pela funcao de saldo (md5)",
  "autorizar_post_do_estorno: corpo e o da 20261241000000, recusa a linha liberada por fora (md5)",
  "reemitir_reembolso_da_devolucao: corpo e o da 20261241000000, pela regra unica (md5)",
  "admin_devolucao_reembolso_por_fora: corpo e o da 20261241000000, pela regra unica e marcando a substituida (md5)",
  "devolucao_avisa_o_cliente: corpo e o da 20261241000000, a loja esta confirmando com o Mercado Pago (md5)",
  "admin_devolucao_reembolso_por_fora_apos_espera: corpo e o da 20261241000000 (md5)",
  "registrar_estorno_manual_apos_espera: corpo e o da 20261241000000 (md5)",
  "pedido_reembolsos_e_saldo: corpo e o da 20261241000000 (md5)",
  "as doze funcoes: atributos do desenho (SECURITY DEFINER, search_path=public, linguagem e volatilidade de cada uma)",
  "as duas regras do servidor (pode_ter_saido e liberavel_apos_espera): EXECUTE fechado a todos (PUBLIC, anon, authenticated e service_role)",
  "as tres portas novas do lojista: EXECUTE so do authenticated (PUBLIC e anon nao)",
  "admin_devolucao_reemitir_reembolso: EXECUTE fechado ao logado e ao visitante (a antiga, sem chamador)",
  "order_refund_prova: so do servidor (RLS ligada, nenhuma policy, nenhum acesso de anon, authenticated e service_role)",
  "order_refund_prova: as tres colunas do desenho (refund_id, substituida_por_manual_em, por_fora_liberado_em)",
  "pedido__saldo_a_estornar: desconta o em duvida pela regra unica e respeita a substituida por manual",
  "as duas saidas dos 7 dias e o painel: a mesma espera (order_refund__liberavel_apos_espera)",
];
/** O rol da 43b (a consulta de AUSENCIA do lote do reembolso em duvida; `ausenciaConfirmadaPor`): as 14 linhas que
 * scripts/publicacao/consultas/43b-antes-reembolso-em-duvida-base-vigente.sql devolve - a base de antes: a tabela de marcas e as
 * cinco funcoes novas ainda NAO existem; as SETE funcoes que a migration reescreve com o corpo vigente (md5) e os atributos de
 * sempre; as duas funcoes de dinheiro que ela chama com o corpo conhecido; a antiga admin_devolucao_reemitir_reembolso existe; o
 * gatilho do aviso da devolucao ligado. NAO mede a ACL. Uma loja que ja tem a migration reprova aqui de proposito. */
const ROL_DA_43B = [
  "controle: funcoes de public visiveis a este papel",
  "order_refund_prova e as cinco funcoes novas ainda NAO existem",
  "pedido__saldo_a_estornar: corpo e o vigente da 20261198000000, sem o em duvida (md5)",
  "solicitar_estorno: corpo e o vigente da 20261197000000 (md5)",
  "admin_devolucao_concluir: corpo e o vigente da 20261197000000 (md5)",
  "autorizar_post_do_estorno: corpo e o vigente da 20261196000000 (md5)",
  "reemitir_reembolso_da_devolucao: corpo e o vigente da 20261226000000 (md5)",
  "admin_devolucao_reembolso_por_fora: corpo e o vigente da 20261226000000 (md5)",
  "devolucao_avisa_o_cliente: corpo e o vigente da 20261225000000 (md5)",
  "as sete funcoes: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, linguagem, volatilidade e retorno)",
  "concluir_estorno: corpo e o conhecido da 2026110000100 (md5; a reemissao o chama)",
  "devolucao__avisar_reembolso: corpo e o da 20261225000000 (md5; o por fora e a saida dos 7 dias o chamam)",
  "admin_devolucao_reemitir_reembolso(uuid, boolean) existe (a migration fecha o EXECUTE dela ao logado)",
  "tr_devolucao_avisa_o_cliente: ligado a devolucao_avisa_o_cliente",
];
/** O rol da 34a (a prova de objetos da migration 20261233000000, o sino do pedido de retirada fala de retirada): as 7 linhas que
 * scripts/publicacao/consultas/34a-conferir-sino-da-retirada-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer estado do
 * banco (funcao ausente vira `AUSENTE` na propria linha): o corpo vivo de notifica_cliente_de_mudanca_de_status e o NOVO (md5), ele traz
 * o texto da retirada e ainda o da entrega, os atributos de sempre, a trigger segue ligada a ele e a ACL e a de hoje.
 * tests/banco/o-sino-do-pedido-de-retirada-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_34A = [
  "controle: funcoes de public visiveis a este papel",
  "notifica_cliente_de_mudanca_de_status: corpo e o da 20261233000000, com o texto da retirada (md5)",
  "notifica_cliente_de_mudanca_de_status: o corpo traz o texto da retirada",
  "notifica_cliente_de_mudanca_de_status: o corpo ainda traz o texto da entrega",
  "notifica_cliente_de_mudanca_de_status: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, trigger)",
  "tr_pedido_avisa_o_cliente: segue ligada a funcao (AFTER UPDATE OF status, por linha)",
  "notifica_cliente_de_mudanca_de_status: EXECUTE como hoje (aberto por heranca do PUBLIC)",
];
/** O rol da 34b (a consulta de AUSENCIA do lote do sino da retirada; `ausenciaConfirmadaPor`): as 6 linhas que
 * scripts/publicacao/consultas/34b-antes-sino-da-retirada-corpo-vigente.sql devolve - a base de antes: a funcao com o corpo da
 * 20261026000000 (md5), sem o texto da retirada, com os atributos de sempre, a trigger ligada e a ACL de hoje. Uma loja que ja tem a
 * migration reprova aqui de proposito, nas linhas do corpo e do marcador. */
const ROL_DA_34B = [
  "controle: funcoes de public visiveis a este papel",
  "notifica_cliente_de_mudanca_de_status: corpo e o da 20261026000000, sem o texto da retirada (md5)",
  "notifica_cliente_de_mudanca_de_status: o corpo ainda NAO traz o texto da retirada",
  "notifica_cliente_de_mudanca_de_status: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=public, trigger)",
  "tr_pedido_avisa_o_cliente: ligada a funcao (AFTER UPDATE OF status, por linha)",
  "notifica_cliente_de_mudanca_de_status: EXECUTE como hoje (aberto por heranca do PUBLIC)",
];
/** O rol da 38a (a prova de objetos da migration 20261237000000, a lojista renomeia e apaga categoria sem deixar produto orfao): as 8
 * linhas que scripts/publicacao/consultas/38a-conferir-gestao-de-categorias-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer
 * estado do banco (funcao ausente vira `AUSENTE` na propria linha): o corpo vivo de cada uma das TRES portas (renomear_categoria,
 * apagar_categoria_vazia, categorias_com_uso) e o NOVO (md5), os atributos das tres, o EXECUTE so de authenticated e service_role, as
 * oito auxiliares categoria__* existem e estao FECHADAS e o gatilho que avisa a vitrine do produto trocado segue ligado.
 * tests/banco/categorias-gestao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_38A = [
  "controle: funcoes de public visiveis a este papel",
  "renomear_categoria: corpo e o da 20261237000000 (md5)",
  "apagar_categoria_vazia: corpo e o da 20261237000000 (md5)",
  "categorias_com_uso: corpo e o da 20261237000000 (md5)",
  "as tres portas: atributos de sempre (SECURITY DEFINER, plpgsql, search_path=public, jsonb; apagar e renomear VOLATILE, categorias_com_uso STABLE)",
  "as tres portas: EXECUTE so para authenticated e service_role (PUBLIC e anon nao)",
  "as oito auxiliares categoria__*: existem e estao fechadas (nenhum papel de fora as executa)",
  "produtos: o gatilho set_ultima_atualizacao (avisa a vitrine do produto trocado) segue ligado",
];
/** O rol da 38b (a consulta de AUSENCIA do lote da gestao de categorias; `ausenciaConfirmadaPor`): as 6 linhas que
 * scripts/publicacao/consultas/38b-antes-gestao-de-categorias-funcoes-ausentes.sql devolve - a base de antes: as tres portas e as oito
 * auxiliares ainda ausentes, as tabelas e colunas de que a migration depende de pe, as funcoes de papel e de acento que ela chama
 * existindo e o gatilho do produto ligado. Uma loja que ja tem a migration reprova aqui de proposito, nas linhas das portas e das
 * auxiliares. */
const ROL_DA_38B = [
  "controle: funcoes de public visiveis a este papel",
  "as tres portas (renomear_categoria, apagar_categoria_vazia, categorias_com_uso) ainda NAO existem",
  "as oito auxiliares categoria__* ainda NAO existem",
  "as tabelas e colunas de que a migration depende estao de pe (categorias, produtos, banners, politica_devolucao)",
  "is_admin(), is_admin_atual() e f_unaccent(text) existem (a migration as chama)",
  "produtos: o gatilho set_ultima_atualizacao (avisa a vitrine do produto trocado) esta ligado",
];
/** O rol da 45a (a prova de objetos da migration 20261242000000, o lucro usa o custo do dia da venda: a tabela lateral so do
 * servidor, o gatilho que copia o custo do produto para cada item que nasce e os dois relatorios do lojista que passam a ler esse
 * custo): as 13 linhas que scripts/publicacao/consultas/45a-conferir-custo-do-dia-aplicado.sql devolve, cada uma UMA vez, as mesmas
 * em qualquer estado do banco (objeto ausente vira `AUSENTE` na propria linha): o controle, o corpo NOVO (md5) das tres funcoes, os
 * atributos delas, o EXECUTE de cada papel (os dois relatorios so do authenticated, a funcao do gatilho fechada a todos), a tabela
 * so do servidor com as tres colunas, a chave primaria e a estrangeira em cascata, o gatilho ligado AFTER INSERT por linha, o
 * marcador de que os relatorios leem o custo do dia e caem no de hoje, e a tabela fora do realtime.
 * tests/banco/custo-do-dia-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_45A = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: corpo e o da 20261242000000, com o custo do dia da venda (md5)",
  "fin_dre: corpo e o da 20261242000000, com o custo do dia da venda (md5)",
  "marketplace_order_item__guarda_o_custo_do_dia: corpo e o da 20261242000000, o gatilho que nunca derruba a compra (md5)",
  "as tres funcoes: atributos do desenho (SECURITY DEFINER, search_path=public, linguagem, volatilidade, retorno e uma assinatura so)",
  "get_admin_analytics_v2 e fin_dre: EXECUTE so do authenticated (PUBLIC e anon nao)",
  "marketplace_order_item__guarda_o_custo_do_dia: EXECUTE fechado a todos (PUBLIC, anon, authenticated e service_role)",
  "marketplace_order_item_custo: so do servidor (RLS ligada, nenhuma policy, nenhum acesso de anon, authenticated e service_role)",
  "marketplace_order_item_custo: as tres colunas do desenho (custo, item_id, registrado_em)",
  "marketplace_order_item_custo: item_id e a chave primaria e acompanha o item (chave estrangeira com ON DELETE CASCADE)",
  "tr_marketplace_order_items_guarda_o_custo_do_dia: ligado, AFTER INSERT por linha, apontando para a funcao do gatilho",
  "get_admin_analytics_v2 e fin_dre: leem o custo do dia e caem no custo de hoje (COALESCE(oic.custo, p.custo))",
  "marketplace_order_item_custo: fora da publicacao do realtime (o custo do lojista nunca vai ao navegador)",
];
/** O rol da 45b (a consulta de AUSENCIA do lote do custo do dia; `ausenciaConfirmadaPor`): as 6 linhas que
 * scripts/publicacao/consultas/45b-antes-custo-do-dia-base-vigente.sql devolve - a base de antes: a funcao do gatilho e o gatilho
 * ainda NAO existem (a tabela lateral pode ficar de um rollback-manual); as DUAS funcoes que a migration reescreve existem com o
 * corpo vigente (md5) e os atributos de sempre; as 12 colunas que os corpos novos leem existem. NAO mede a ACL. Uma loja que ja tem
 * a migration reprova aqui de proposito. */
const ROL_DA_45B = [
  "controle: funcoes de public visiveis a este papel",
  "a funcao do gatilho e o gatilho ainda NAO existem (a tabela lateral pode ficar de um rollback-manual)",
  "get_admin_analytics_v2: corpo e o vigente da 20261234000000, sem o custo do dia (md5)",
  "fin_dre: corpo e o vigente da 20261199000000, sem o custo do dia (md5)",
  "as duas funcoes: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, linguagem, volatilidade e retorno)",
  "as 12 colunas que os corpos novos leem existem (itens do pedido, produtos e itens da devolucao)",
];
/** O rol da 46a (a prova de objetos da migration 20261243000000, desfazer o recebimento recusa pedido com devolucao viva: SO o
 * corpo de registrar_pagamento_recebido(uuid, boolean)): as 6 linhas que
 * scripts/publicacao/consultas/46a-conferir-desfazer-recebimento-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer estado
 * do banco (objeto ausente vira `AUSENTE` na propria linha): o controle, o corpo NOVO (md5), os atributos de sempre, o EXECUTE de
 * cada papel (authenticated e service_role sim; PUBLIC e anon nao), a frase da recusa com o criterio da devolucao viva no corpo e a
 * checagem depois da trava do pedido (FOR UPDATE) e antes do UPDATE que desfaz.
 * tests/banco/desfazer-recebimento-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_46A = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_pagamento_recebido: corpo e o da 20261243000000, com a recusa da devolucao viva (md5)",
  "registrar_pagamento_recebido: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos)",
  "registrar_pagamento_recebido: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
  "registrar_pagamento_recebido: a frase da recusa e o criterio da devolucao viva (NOT IN recusada, cancelada, reprovada) estao no corpo",
  "registrar_pagamento_recebido: a checagem vem depois da trava do pedido (FOR UPDATE) e antes do UPDATE que desfaz",
];
/** O rol da 46b (a consulta de AUSENCIA do lote do desfazer o recebimento; `ausenciaConfirmadaPor`): as 6 linhas que
 * scripts/publicacao/consultas/46b-antes-desfazer-recebimento-base-vigente.sql devolve - a base de antes: o corpo vigente da
 * 20261197000000 (md5) sem a recusa, os atributos de sempre, o EXECUTE como hoje, is_admin() e is_admin_atual() de pe e as 14 colunas
 * que o corpo le ou grava. Uma loja que ja tem a migration reprova aqui de proposito. */
const ROL_DA_46B = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_pagamento_recebido: corpo e o vigente da 20261197000000, sem a recusa da devolucao viva (md5)",
  "registrar_pagamento_recebido: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos)",
  "registrar_pagamento_recebido: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
  "is_admin() e is_admin_atual() existem (o corpo as chama)",
  "as 14 colunas que o corpo le ou grava existem (pedidos, historico de pagamento e devolucoes)",
];
/** O rol da 47a (a prova de objetos da migration 20261244000000, a loja escolhe como entrega na cidade e em quantos dias: os
 * corpos de create_marketplace_order_v23, create_marketplace_order_v24 e upsert_store_config, as duas colunas novas de store_config
 * com a CHECK do prazo, a trigger do So retiro e a view de 47 colunas): as 9 linhas que
 * scripts/publicacao/consultas/47a-conferir-a-loja-escolhe-como-entrega-aplicado.sql devolve, cada uma UMA vez, as mesmas em qualquer
 * estado do banco (objeto ausente vira `AUSENTE` na propria linha): o controle, os tres corpos (md5), os atributos e o EXECUTE das
 * tres funcoes, as colunas e a CHECK, a trigger com a funcao dela e a view.
 * tests/banco/a-loja-escolhe-como-entrega-portao-viva.cjs prova, num Postgres real, que este rol e EXATAMENTE o que a consulta devolve. */
const ROL_DA_47A = [
  "controle: funcoes de public visiveis a este papel",
  "as tres funcoes: EXECUTE como sempre (PUBLIC nunca; authenticated e service_role sim; anon sim nas duas compras e nao na upsert)",
  "as tres funcoes: uma assinatura so cada e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno)",
  "create_marketplace_order_v23: corpo e o da 20261244000000, com o So retiro e a retirada livre (md5)",
  "create_marketplace_order_v24: corpo e o da 20261244000000, com o So retiro e a retirada livre (md5)",
  "store_config: local_delivery_enabled boolean NOT NULL DEFAULT true, local_delivery_days integer NOT NULL DEFAULT 1 e a CHECK do prazo de 0 a 30",
  "store_config_so_retirada_exige_retirada: trigger ligada (BEFORE INSERT OR UPDATE por linha), corpo da migration (md5) e a funcao dela sem EXECUTE para ninguem",
  "upsert_store_config: corpo e o da 20261244000000, que grava as duas chaves novas (md5)",
  "v_store_config: as 47 colunas na ordem (as 45 de antes + local_delivery_enabled e local_delivery_days no fim), legivel por anon, authenticated e service_role",
];
/** O rol da 47b (a consulta de AUSENCIA do lote da entrega na cidade; `ausenciaConfirmadaPor`): as 9 linhas que
 * scripts/publicacao/consultas/47b-antes-a-loja-escolhe-como-entrega-base-vigente.sql devolve - a base de antes: os tres corpos
 * vigentes (md5 da 20261229000000, da 20261236000000 e da 20261239000000), os atributos e o EXECUTE de sempre, as colunas, a CHECK,
 * a trigger e a funcao dela ainda ausentes, a view de 45 colunas e o que os corpos novos leem de pe. Uma loja que ja tem a
 * migration reprova aqui de proposito, nas linhas dos corpos, das colunas e da view. */
const ROL_DA_47B = [
  "controle: funcoes de public visiveis a este papel",
  "as duas colunas novas, a CHECK do prazo, a trigger do So retiro e a funcao dela ainda nao existem",
  "as tres funcoes: EXECUTE como sempre (PUBLIC nunca; authenticated e service_role sim; anon sim nas duas compras e nao na upsert)",
  "as tres funcoes: uma assinatura so cada e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno)",
  "create_marketplace_order_v23: corpo e o vigente da 20261229000000, sem o So retiro (md5)",
  "create_marketplace_order_v24: corpo e o vigente da 20261236000000, sem o So retiro (md5)",
  "store_config.enabled_shipping_methods, store_config.store_address e store_config.origin_cep existem (os corpos novos as leem) e is_local_cep(text, text, text) tambem",
  "upsert_store_config: corpo e o vigente da 20261239000000, sem as duas chaves novas (md5)",
  "v_store_config: as 45 colunas de hoje, na ordem (md5 da lista), sem as duas novas",
];
/** O CONTRATO ÚNICO do rol fechado, pela CONSULTA: a pré-checagem do ledger
 * (`conferirAntesDeGravar`) e o veredito que o portão lê (`veredictoDaConsulta`)
 * usam ESTA tabela — a lista não existe em outro lugar. As consultas das faixas
 * 72..83 e as antigas (1a/2a/6a/7a…) ficam de fora de propósito. */
// 48a/48b: só analytics, quatro linhas fixas; o corpo muda de 42 para 45, atributos e ACL iguais.
const ROL_DA_48A = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: corpo e o da 20261245000000, com o desconto proporcional (md5)",
  "get_admin_analytics_v2: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno json, um argumento)",
  "get_admin_analytics_v2: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
];
const ROL_DA_48B = ROL_DA_48A.map((item) =>
  item.replace(
    "20261245000000, com o desconto proporcional",
    "20261242000000, antes do desconto proporcional",
  ),
);

const ROL_DA_53A = ROL_DA_48A.map((item) =>
  item.replace(
    "20261245000000, com o desconto proporcional",
    "20261250000000, com o faturamento potencial",
  ),
);
const ROL_DA_53B = ROL_DA_53A.map((item) =>
  item.replace(
    "20261250000000, com o faturamento potencial",
    "20261245000000, antes do faturamento potencial",
  ),
);

const ROL_DA_54A = ROL_DA_53A.map((item) =>
  item.replace(
    "20261250000000, com o faturamento potencial",
    "20261251000000, com o lucro do estoque por variante",
  ),
);
const ROL_DA_54B = ROL_DA_54A.map((item) =>
  item.replace(
    "20261251000000, com o lucro do estoque por variante",
    "20261250000000, antes do lucro do estoque por variante",
  ),
);

// Lote 55: 20261252, catálogo apenas; rollback preserva a tabela privada.
const ROL_DA_55A = [
  "controle: funcoes de public visiveis a este papel",
  "fin_caixa_fechar_sessao: corpo conhecido (md5)",
  "fin_caixa_movimentar_com_chave: corpo conhecido (md5)",
  "rpcs novas do caixa: atributos e dependencias de sempre",
  "rpcs novas do caixa: EXECUTE de authenticated e service_role, PUBLIC e anon sem",
  "rpcs antigas do caixa: corpo de sempre (md5)",
  "fin_caixa_movimento_tentativas: forma conhecida",
  "fin_caixa_movimento_tentativas: so servidor, RLS e nenhuma politica",
];
const ROL_DA_55B = [
  "controle: funcoes de public visiveis a este papel",
  "rpcs novas do caixa: ausentes",
  "rpcs antigas do caixa: corpo de sempre (md5)",
  "rpcs antigas do caixa: EXECUTE de authenticated e service_role, PUBLIC e anon sem",
  "fin_caixa_movimento_tentativas: forma conhecida",
  "fin_caixa_movimento_tentativas: so servidor, RLS e nenhuma politica",
];

// Lote 49: 20261246000000, catalogo apenas; os dois lados tem o mesmo rol fechado.
const ROL_DA_49A = [
  "controle: funcoes de public visiveis a este papel",
  "fin_lancamento_salvar: corpo conhecido (md5)",
  "fin_lancamento_salvar: atributos e dependencias de sempre",
  "fin_lancamento_salvar: EXECUTE de authenticated e service_role, PUBLIC e anon sem",
  "fin_lancamento_tentativas: forma conhecida",
  "fin_lancamento_tentativas: so servidor, RLS e nenhuma politica",
];
const ROL_DA_49B = [...ROL_DA_49A];

// Lote 50: 20261247000000, catalogo apenas; os dois lados tem o mesmo rol fechado.
const ROL_DA_50A = [
  "controle: funcoes de public visiveis a este papel",
  "marketplace_order_internal_notes: forma conhecida (colunas, restricoes, valores padrao, gatilho)",
  "marketplace_order_internal_notes: RLS ligada e uma unica politica, so do admin de agora",
  "marketplace_order_internal_notes: ACL so authenticated (SELECT, INSERT, UPDATE, DELETE), nada a anon, PUBLIC e service_role",
  "marketplace_order_internal_notes: dono certo, fora do realtime e sem ACL de coluna",
  "dependencias: marketplace_orders, portas do admin de agora e funcao do carimbo",
];
const ROL_DA_50B = [...ROL_DA_50A];

// Lote 51: 20261248000000 (so privilegio de coluna), catalogo apenas. Os dois lados tem rol proprio: a 51a
// descreve o estado FECHADO, a 51b o de ANTES (authenticated ainda atualiza notes); a 51b nao prova ausencia.
const ROL_DA_51A = [
  "controle: funcoes de public visiveis a este papel",
  "notes: sem UPDATE para authenticated, anon e PUBLIC (coluna, tabela inteira ou heranca)",
  "tracking_code: authenticated atualiza so ele (sem GRANT OPTION), nenhuma outra coluna",
  "anon e PUBLIC: sem UPDATE em coluna alguma de marketplace_orders",
  "service_role: atualiza notes e tracking_code",
  "dependencias: marketplace_orders (notes e tracking_code) e os papeis anon, authenticated e service_role",
];
const ROL_DA_51B = [
  "controle: funcoes de public visiveis a este papel",
  "authenticated: atualiza notes e tracking_code por coluna, sem GRANT OPTION e nenhuma outra coluna",
  "authenticated e anon: sem UPDATE de tabela inteira em marketplace_orders (nem por PUBLIC ou heranca)",
  "anon e PUBLIC: sem UPDATE em coluna alguma de marketplace_orders",
  "service_role: atualiza notes e tracking_code",
  "dependencias: marketplace_orders (notes e tracking_code) e os papeis anon, authenticated e service_role",
];
// Lote 52: corpo do PDV e nota privada OPERACIONAL nos dois lados; a 52b nao prova ausencia.
const ROL_DA_52A = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_venda_presencial: sobrecargas",
  "registrar_venda_presencial: corpo da 20261249000000 (motivo privado, md5)",
  "registrar_venda_presencial: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=pg_catalog, pg_temp)",
  "registrar_venda_presencial: EXECUTE so authenticated, sem GRANT OPTION nem privilegio inesperado",
  "marketplace_orders: indice unico valido da chave de idempotencia",
  "marketplace_order_internal_notes: forma conhecida (colunas, restricoes, valores padrao, gatilho)",
  "marketplace_order_internal_notes: RLS ligada e uma unica politica, so do admin de agora",
  "marketplace_order_internal_notes: ACL so authenticated (SELECT, INSERT, UPDATE, DELETE), nada a anon, PUBLIC e service_role",
  "marketplace_order_internal_notes: dono certo, fora do realtime e sem ACL de coluna",
  "dependencias: marketplace_orders, portas do admin de agora e funcao do carimbo",
];
const ROL_DA_52B = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_venda_presencial: sobrecargas",
  "registrar_venda_presencial: corpo conhecido da 20261235 ou 20261249 (md5)",
  "registrar_venda_presencial: atributos de sempre (SECURITY DEFINER, VOLATILE, search_path=pg_catalog, pg_temp)",
  "registrar_venda_presencial: EXECUTE so authenticated, sem GRANT OPTION nem privilegio inesperado",
  "marketplace_orders: indice unico valido da chave de idempotencia",
  "marketplace_order_internal_notes: forma conhecida (colunas, restricoes, valores padrao, gatilho)",
  "marketplace_order_internal_notes: RLS ligada e uma unica politica, so do admin de agora",
  "marketplace_order_internal_notes: ACL so authenticated (SELECT, INSERT, UPDATE, DELETE), nada a anon, PUBLIC e service_role",
  "marketplace_order_internal_notes: dono certo, fora do realtime e sem ACL de coluna",
  "dependencias: marketplace_orders, portas do admin de agora e funcao do carimbo",
];
// Lote 56: 20261260000000, catalogo apenas; tabela privada do diagnostico do cartao. Os dois lados tem rol proprio:
// a 56a descreve a tabela PRESENTE e fechada ao servidor, a 56b prova a AUSENCIA dela (o rollback derruba a tabela).
const ROL_DA_56A = [
  "controle: funcoes de public visiveis a este papel",
  "tentativas_cartao_diagnostico: forma conhecida (colunas, restricoes, valores padrao, comentario)",
  "tentativas_cartao_diagnostico: indices (o unico do par mp_order_id e mp_payment_id e o da consulta por pedido), todos validos",
  "tentativas_cartao_diagnostico: so servidor (service_role com SELECT, INSERT e UPDATE; nada a anon, authenticated e PUBLIC)",
  "tentativas_cartao_diagnostico: RLS ligada (sem FORCE) e nenhuma politica",
  "tentativas_cartao_diagnostico: dono certo, sem gatilho, fora do realtime e sem ACL de coluna",
  "dependencias: marketplace_orders (id uuid) e os papeis anon, authenticated e service_role",
];
const ROL_DA_56B = [
  "controle: funcoes de public visiveis a este papel",
  "tentativas_cartao_diagnostico: tabela, indices e restricao unica ainda nao existem",
  "dependencias: marketplace_orders (id uuid) existe",
  "dependencias: os papeis anon, authenticated e service_role existem",
];
// Lote 57: mesmos cinco fatos de catalogo, corpos diferentes ANTES/DEPOIS.
const ROL_DA_57 = [
  "controle: funcoes de public visiveis a este papel",
  "concluir_estorno: corpo exato (md5)",
  "pagamentos_a_reconciliar: corpo exato (md5)",
  "as duas funcoes: assinaturas, atributos e EXECUTE so do servidor",
  "dependencia 20261241: marcas e corpos do saldo em duvida presentes",
];
// Lote 58: a 280 troca a assinatura, sem sobrecarga. ANTES exige só a 249;
// DEPOIS exige só a 280. A nota privada continua operacional nos dois lados.
const ROL_DA_58A = [
  ...ROL_DA_52A.slice(0, 2),
  "registrar_venda_presencial: corpo da 20261280000000 (total conferido, md5)",
  ...ROL_DA_52A.slice(3),
];
const ROL_DA_58B = [
  ...ROL_DA_52A.slice(0, 2),
  "registrar_venda_presencial: corpo da 20261249000000 (base anterior, md5)",
  ...ROL_DA_52A.slice(3),
];
// Lote 59: a 290 so troca o corpo de fin__forma_do_pedido. ANTES exige o corpo
// da 177; DEPOIS exige o da 290. Assinatura, atributos e ACL iguais nos dois lados.
const ROL_DA_59A = [
  "controle: funcoes de public visiveis a este papel",
  "fin__forma_do_pedido: corpo da 20261290000000 (online sem forma, md5)",
  "fin__forma_do_pedido: assinatura e atributos (sql, IMMUTABLE, search_path=public, sem SECURITY DEFINER nem sobrecarga)",
  "fin__forma_do_pedido: sem EXECUTE para PUBLIC, anon e authenticated",
];
const ROL_DA_59B = [
  ROL_DA_59A[0],
  "fin__forma_do_pedido: corpo da 20261177000000 (base anterior, md5)",
  ...ROL_DA_59A.slice(2),
];
const ROL_DA_60 = [
  "controle: funcoes de public visiveis a este papel",
  "upsert_store_config: corpo exato (md5)",
  "upsert_store_config: assinatura, atributos e ACL preservados",
  "store_config: estilo restrito e com padrao completo",
  "v_store_config: colunas na ordem e leitura publica preservada",
];
const ROL_DA_61A = [
  "categorias: RLS ativa e quatro policies originais",
  "categorias: leitura publica e UPDATE authenticated por grant de tabela",
  "categorias.icone: text nulavel sem default",
  "categorias_icone_check: 14 chaves exatas e validada",
];
const ROL_DA_61B = [
  ...ROL_DA_61A.slice(0, 2),
  "categorias.icone: ausente ou text nulavel preservada",
  "categorias_icone_check: ausente",
];
const ROL_DA_67 = [
  "admin_devolucao_concluir: unica assinatura conhecida",
  "admin_devolucao_concluir: corpo exato (md5)",
  "admin_devolucao_concluir: atributos preservados",
  "admin_devolucao_concluir: authenticated permitido, PUBLIC e anon sem",
];
// 64a/64b (20261340000000): o mesmo rol nos dois sentidos; so o rotulo da linha das politicas muda.
const ROL_DA_64A = [
  "controle: catalogo publico visivel",
  "perfil, endereco e notificacoes: 13 politicas com a porta do admin atual",
  "portas do admin atual: corpos, dono e EXECUTE",
  "tabelas das 13 politicas: RLS ligada e sem FORCE",
];
const ROL_DA_64B = [
  "controle: catalogo publico visivel",
  "perfil, endereco e notificacoes: 13 politicas com a porta is_admin de antes",
  "portas do admin atual: corpos, dono e EXECUTE",
  "tabelas das 13 politicas: RLS ligada e sem FORCE",
];
// 65a/65b/66a/66b (20261341000000 e 20261342000000): corpo de get_orders_by_otp_v2 por md5 + atributos.
const ROL_DA_65A = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v2: corpo trava a linha do codigo (20261341000000 ou sucessora, md5)",
  "get_orders_by_otp_v2: assinatura, atributos e EXECUTE preservados",
];
const ROL_DA_65B = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v2: corpo da 20261217000000 (base anterior, md5)",
  "get_orders_by_otp_v2: assinatura, atributos e EXECUTE preservados",
];
const ROL_DA_66A = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v2: corpo sem a nota do pedido (20261342000000, md5)",
  "get_orders_by_otp_v2: assinatura, atributos e EXECUTE preservados",
];
const ROL_DA_66B = [
  "controle: funcoes de public visiveis a este papel",
  "get_orders_by_otp_v2: corpo da 20261341000000 (base anterior, md5)",
  "get_orders_by_otp_v2: assinatura, atributos e EXECUTE preservados",
];
const ROL_DA_74A = [
  "controle: catalogo publico visivel",
  "codigo_barras: colunas e indices unicos por tabela",
  "gatilhos: funcoes com corpo exato e atributos",
  "gatilhos: funcoes sem EXECUTE para PUBLIC, anon, authenticated e service_role",
  "gatilhos: BEFORE INSERT OR UPDATE OF codigo_barras ligados nas duas tabelas",
];
const ROL_DA_63A = [
  "categorias: RLS ativa e quatro policies originais",
  "categorias: leitura publica e UPDATE authenticated por grant de tabela",
  "categorias.icone e categorias_icone_check: 14 chaves da 20261300000000 intactas",
  "categorias.icone_forma: text nulavel sem default",
  "categorias_icone_forma_check: so path SVG ate 400 caracteres e validada",
];
const ROL_DA_63B = [
  ...ROL_DA_63A.slice(0, 3),
  "categorias.icone_forma: ausente",
  "categorias_icone_forma_check: ausente",
];
// Lote 80 (20261349000000, o pedido entregue entra na fila de reconciliacao): os mesmos quatro fatos ANTES/DEPOIS;
// so o corpo (md5) e a contagem de delivered trocam de valor.
const ROL_DA_80 = [
  "controle: funcoes de public visiveis a este papel",
  "pagamentos_a_reconciliar: corpo exato (md5)",
  "pagamentos_a_reconciliar: delivered nas duas listas de status",
  "pagamentos_a_reconciliar: assinatura, atributos e EXECUTE so do servidor",
];
// Lote 81 (20261350000000, a compra online trava o preco e espera a mesma chave): os mesmos sete fatos ANTES/DEPOIS
// (controle, md5 de v23 e de v24, as travas do carrinho em ordem global e a do produto, o advisory lock da chave, atributos
// e EXECUTE); so os valores trocam.
const ROL_DA_81 = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo e o da 20261350000000, com a ordem global das travas, a trava do produto e a espera da mesma chave (md5)",
  "create_marketplace_order_v24: corpo e o da 20261350000000, com a ordem global das travas, a trava do produto e a espera da mesma chave (md5)",
  "as duas compras: as travas do carrinho saem em ordem global (variacoes por id, depois produtos por id) e a leitura do passo 3 tranca a variacao e o produto (ordem 2 vezes; OF v, p uma vez; nenhuma OF v sozinha)",
  "as duas compras: a mesma chave de idempotencia espera a primeira (advisory lock pedido_online:, uma vez)",
  "as duas compras: uma assinatura so cada e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "as duas compras: EXECUTE como sempre (PUBLIC nao; anon, authenticated e service_role sim)",
];
// A 81b tem rotulos proprios (o estado ANTES descreve o corpo vigente da 244), como a 61a/61b.
const ROL_DA_81B = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo e o vigente da 20261244000000, sem a ordem global das travas, a trava do produto nem a espera da mesma chave (md5)",
  "create_marketplace_order_v24: corpo e o vigente da 20261244000000, sem a ordem global das travas, a trava do produto nem a espera da mesma chave (md5)",
  "as duas compras: as travas ainda saem na ordem do carrinho e a leitura do passo 3 tranca so a variacao (nenhuma ordem global; nenhuma OF v, p; uma OF v sozinha)",
  "as duas compras: ainda sem o advisory lock da chave de idempotencia pedido_online:",
  "as duas compras: uma assinatura so cada e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "as duas compras: EXECUTE como sempre (PUBLIC nao; anon, authenticated e service_role sim)",
];
// Lote 84 (20261352000000, o produto e a grade salvam numa transacao so: funcao NOVA salvar_produto_com_grade).
const ROL_DA_84A = [
  "controle: catalogo publico visivel",
  "salvar_produto_com_grade: uma so, com o corpo da 20261352000000 (md5)",
  "salvar_produto_com_grade: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path=public, jsonb)",
  "salvar_produto_com_grade: EXECUTE so para authenticated e service_role (PUBLIC e anon nao)",
  "gatilhos de versao: set_ultima_atualizacao em produtos e sync_produto_ultima_atualizacao em variacoes ligados",
];
const ROL_DA_84B = [
  "controle: catalogo publico visivel",
  "salvar_produto_com_grade: ainda NAO existe",
  "is_admin() e is_admin_atual() existem (a funcao nova as chama)",
  "gatilhos de versao: set_ultima_atualizacao em produtos e sync_produto_ultima_atualizacao em variacoes ligados",
];
// Lote 85 (20261380000000, o aviso de cancelados antigos conta so pendencia real: get_admin_orders_cancelados_recentes).
const ROL_DA_85 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_orders_cancelados_recentes: corpo exato (md5)",
  "get_admin_orders_cancelados_recentes: assinatura e atributos conhecidos",
  "get_admin_orders_cancelados_recentes: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 86 (20261381000000, o ex-admin perde o acesso na hora no resto do painel: 21 politicas de 10 tabelas, a politica nova de
// leitura do admin em banners e 10 RPCs).
const ROL_DA_86A = [
  "controle: catalogo publico visivel",
  "portas do admin atual: corpos e seguranca",
  "tabelas do lote: RLS ligada e sem FORCE",
  "politica: public._ninja_migrations / Admins full access on _ninja_migrations",
  "politica: public.app_settings / Admins legacy access on app_settings",
  "politica: public.assinatura_da_loja / assinatura_da_loja_admin_select_policy",
  "politica: public.banners / banners_select_policy",
  "politica: public.banners / banners_admin_insert_policy",
  "politica: public.banners / banners_admin_update_policy",
  "politica: public.banners / banners_admin_delete_policy",
  "politica: public.categorias / categorias_admin_insert_policy",
  "politica: public.categorias / categorias_admin_update_policy",
  "politica: public.categorias / categorias_admin_delete_policy",
  "politica: public.marketplace_ai_state / marketplace_ai_state_admin_select",
  "politica: public.marketplace_ai_state / marketplace_ai_state_admin_insert",
  "politica: public.marketplace_ai_state / marketplace_ai_state_admin_update",
  "politica: public.marketplace_ai_state / marketplace_ai_state_admin_delete",
  "politica: public.shipping_calculation_logs / Admins have full access to shipping calculation logs",
  "politica: public.shipping_quotes_cache / Admins have full access to shipping_quotes_cache",
  "politica: public.store_config / store_config_admin_insert_policy",
  "politica: public.store_config / store_config_admin_update_policy",
  "politica: public.store_config / store_config_admin_delete_policy",
  "politica: public.vor_receipts / Admins can view all VOR receipts",
  "politica: public.vor_receipts / vor_receipts_insert_policy",
  "politica: public.banners / banners_admin_select_policy",
  "RPC: public.get_admin_reviews_paged(text,text,integer,integer)",
  "RPC: public.get_admin_questions_paged(text,text,integer,integer)",
  "RPC: public.get_admin_products_paged(text,text,text,text,integer,integer)",
  "RPC: public.get_reviews_metrics(text,integer)",
  "RPC: public.buscar_por_codigo_barras(text)",
  "RPC: public.read_store_identity()",
  "RPC: public.assinatura_da_loja_ler()",
  "RPC: public.record_vor_action(text,jsonb,jsonb,text)",
  "RPC: public.reorder_banners_atomic(text,uuid,uuid)",
  "RPC: public.swap_banner_order(uuid,uuid)",
  "varredura: nenhuma politica das 10 tabelas ainda usa is_admin()",
];
const ROL_DA_86B = [
  "controle: catalogo publico visivel",
  "portas do admin atual: corpos e seguranca",
  "tabelas do lote: RLS ligada e sem FORCE",
  "politica (antes): public._ninja_migrations / Admins full access on _ninja_migrations",
  "politica (antes): public.app_settings / Admins legacy access on app_settings",
  "politica (antes): public.assinatura_da_loja / assinatura_da_loja_admin_select_policy",
  "politica (antes): public.banners / banners_select_policy",
  "politica (antes): public.banners / banners_admin_insert_policy",
  "politica (antes): public.banners / banners_admin_update_policy",
  "politica (antes): public.banners / banners_admin_delete_policy",
  "politica (antes): public.categorias / categorias_admin_insert_policy",
  "politica (antes): public.categorias / categorias_admin_update_policy",
  "politica (antes): public.categorias / categorias_admin_delete_policy",
  "politica (antes): public.marketplace_ai_state / marketplace_ai_state_admin_select",
  "politica (antes): public.marketplace_ai_state / marketplace_ai_state_admin_insert",
  "politica (antes): public.marketplace_ai_state / marketplace_ai_state_admin_update",
  "politica (antes): public.marketplace_ai_state / marketplace_ai_state_admin_delete",
  "politica (antes): public.shipping_calculation_logs / Admins have full access to shipping calculation logs",
  "politica (antes): public.shipping_quotes_cache / Admins have full access to shipping_quotes_cache",
  "politica (antes): public.store_config / store_config_admin_insert_policy",
  "politica (antes): public.store_config / store_config_admin_update_policy",
  "politica (antes): public.store_config / store_config_admin_delete_policy",
  "politica (antes): public.vor_receipts / Admins can view all VOR receipts",
  "politica (antes): public.vor_receipts / vor_receipts_insert_policy",
  "politica (antes): public.banners / banners_admin_select_policy ainda nao existe",
  "RPC: public.get_admin_reviews_paged(text,text,integer,integer)",
  "RPC: public.get_admin_questions_paged(text,text,integer,integer)",
  "RPC: public.get_admin_products_paged(text,text,text,text,integer,integer)",
  "RPC: public.get_reviews_metrics(text,integer)",
  "RPC: public.buscar_por_codigo_barras(text)",
  "RPC: public.read_store_identity()",
  "RPC: public.assinatura_da_loja_ler()",
  "RPC: public.record_vor_action(text,jsonb,jsonb,text)",
  "RPC: public.reorder_banners_atomic(text,uuid,uuid)",
  "RPC: public.swap_banner_order(uuid,uuid)",
  "varredura (antes): as 10 tabelas tem exatamente 21 politicas com is_admin()",
];
// Lote 88 (20261383000000, so o dono da loja define cargo: tabelas dono_da_loja e cargo_log, a funcao definir_cargo e o gatilho que
// barra mudanca de papel por qualquer outro caminho). A 88b NAO exige dono cadastrado nem a 88a: o cadastro do dono e passo manual.
const ROL_DA_88A = [
  "controle: catalogo publico visivel",
  "definir_cargo: uma so, com o corpo da 20261383000000 (md5)",
  "definir_cargo: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path fixo, jsonb, uuid e text)",
  "definir_cargo: EXECUTE so para authenticated (PUBLIC, anon e service_role nao)",
  "papel_so_pelo_definir_cargo: uma so, com o corpo da 20261383000000 (md5), gatilho plpgsql sem SECURITY DEFINER e sem EXECUTE para ninguem",
  "gatilho tr_papel_so_pelo_definir_cargo em profiles: BEFORE UPDATE por linha, ligado, e entre tr_ensure_role_protection e tr_prevent_role_change",
  "dono_da_loja e cargo_log: tabelas comuns com RLS ligada sem FORCE, uma politica de SELECT (authenticated) cada",
  "dono_da_loja e cargo_log: so SELECT para authenticated e service_role; nenhuma escrita para ninguem de aplicacao; anon e PUBLIC nada",
  "dono_da_loja: no maximo uma linha por banco (chave primaria na coluna loja, CHECK loja) e user_id aponta para auth.users sem apagar em cascata",
];
const ROL_DA_88B = [
  "controle: catalogo publico visivel",
  "definir_cargo e papel_so_pelo_definir_cargo: ainda NAO existem",
  "gatilho tr_papel_so_pelo_definir_cargo: ainda NAO existe em profiles",
  "dono_da_loja e cargo_log: ainda NAO existem",
  "as portas do admin atual existem com o corpo da 20261197000000 (md5) e rls_admin_atual() executavel pelo authenticated",
  "os tres gatilhos de papel da 20261199000000 existem, ligados, com os corpos (md5) que a migration supoe",
  "a ordem dos gatilhos BEFORE UPDATE de profiles deixa o nome novo entre tr_ensure_role_protection e tr_prevent_role_change",
  "profiles.role e auth.users.raw_app_meta_data existem e profiles tem RLS ligada",
];
// Lote 89 (20261384000000, o pedido pago pelo app exige conta: create_marketplace_order_v24 recusa 'online' sem sessao). A 89a e a 89b
// tem o MESMO rol; muda o esperado de duas linhas (o md5 do corpo da v24 e a presenca da recusa).
const ROL_DA_89 = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v24: corpo exato (md5)",
  "create_marketplace_order_v24: o corpo recusa o pagamento pelo app sem conta (uma vez)",
  "create_marketplace_order_v23: corpo inalterado, o da 20261350000000 (md5)",
  "create_marketplace_order_v24: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "create_marketplace_order_v24: EXECUTE para anon, authenticated e service_role, sem PUBLIC",
];
// Lote 91 (20261386000000, o preco do produto deixa historico: tabela produto_historico_preco, a funcao registrar_historico_de_preco e o
// gatilho em produtos). A 91a e a 91b nao se parecem: a 91a prova o que ficou; a 91b prova a ausencia e as premissas. A 91a negativa
// (antes do apply) responde "nao" em tudo menos no controle, nunca erro.
const ROL_DA_91A = [
  "controle: catalogo publico visivel",
  "registrar_historico_de_preco: uma so, com o corpo da 20261386000000 (md5)",
  "registrar_historico_de_preco: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path fixo, retorna trigger) e EXECUTE para ninguem de aplicacao",
  "gatilho tr_produto_historico_de_preco em produtos: AFTER INSERT OR UPDATE OF preco_venda por linha, ligado, apontando para a funcao",
  "produto_historico_preco: tabela comum com RLS ligada sem FORCE e uma so politica, de SELECT para authenticated, so do admin atual",
  "produto_historico_preco: so SELECT para authenticated e service_role; nenhuma escrita para ninguem de aplicacao; anon e PUBLIC nada",
  "produto_historico_preco: as 7 colunas com o tipo certo, chave primaria, FK para produtos ON DELETE CASCADE, CHECK de origem e o indice (produto_id, mudado_em DESC)",
  "backfill: nenhum produto ficou sem linha de historico (conta, nao lista)",
];
const ROL_DA_91B = [
  "controle: catalogo publico visivel",
  "produto_historico_preco, registrar_historico_de_preco e tr_produto_historico_de_preco: ainda NAO existem",
  "produtos: id uuid e preco_venda numeric existem e a tabela tem RLS ligada",
  "rls_admin_atual() existe com o corpo da 20261197000000 (md5) e e executavel pelo authenticated",
];
// Lote 92 (20261387000000, a busca de pedido pelo numero nao vira busca de telefone: get_admin_orders_paged).
const ROL_DA_92 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_orders_paged: corpo exato (md5)",
  "get_admin_orders_paged: assinatura e atributos conhecidos",
  "get_admin_orders_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 95 (20261389000000, o frete tem limite de cotacoes por origem: tabela frete_cota_por_origem e a funcao frete_consumir_cota, o contador que a
// edge calculate-shipping consulta). A 95a prova o que ficou; a 95b prova a ausencia e as premissas. A 95a negativa (antes do apply)
// responde "nao" em tudo menos no controle, nunca erro. Nenhuma das duas le linha de tabela.
const ROL_DA_95A = [
  "controle: catalogo publico visivel",
  "frete_consumir_cota: uma so, com o corpo da 20261389000000 (md5)",
  "frete_consumir_cota: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path fixo, retorna jsonb, 3 argumentos) e EXECUTE so para service_role",
  "frete_cota_por_origem: tabela comum com RLS ligada sem FORCE e nenhuma politica",
  "frete_cota_por_origem: nenhum privilegio para anon, authenticated, service_role nem PUBLIC",
  "frete_cota_por_origem: as 3 colunas com o tipo certo, chave primaria (origem, janela_inicio), CHECK de origem e de chamadas e o indice por janela_inicio",
];
const ROL_DA_95B = [
  "controle: catalogo publico visivel",
  "frete_cota_por_origem e frete_consumir_cota: ainda NAO existem",
  "os papeis anon, authenticated e service_role existem (o REVOKE e o GRANT da migration citam os tres)",
];
// Lote 96 (20261389100000, o estoque que volta tranca na mesma ordem da compra: so a funcao devolver_estoque e' redefinida, UM CREATE OR REPLACE).
// A 96a prova o corpo novo; a 96b prova que o corpo vivo ainda e' o da 20261175000000 (o unico que a migration troca). A 96a negativa
// (antes do apply) responde "nao" em tudo menos no controle e nos atributos, nunca erro. Nenhuma das duas le linha de tabela.
const ROL_DA_96A = [
  "controle: catalogo publico visivel",
  "devolver_estoque: uma so, com o corpo da 20261389100000 (md5)",
  "devolver_estoque: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path=public, retorna integer, argumento p_order_id uuid) e EXECUTE de ninguem de aplicacao (anon, authenticated, PUBLIC)",
];
const ROL_DA_96B = [
  "controle: catalogo publico visivel",
  "devolver_estoque: uma so, com o corpo VIGENTE da 20261175000000 (md5)",
  "devolver_estoque: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path=public, retorna integer, argumento p_order_id uuid) e EXECUTE de ninguem de aplicacao (anon, authenticated, PUBLIC)",
  "marketplace_order_items (order_id, product_id, variant_id), product_variants (id, product_id) e produtos (id) existem como uuid",
];
// Lote 97 (20261390000000, o lucro do Inicio conta o mes inteiro: painel_inicio redefinida, so a janela do lucro). A 97a e a 97b
// tem o mesmo rol; a 97a espera o corpo da 20261390000000 e a 97b o da 20261228000000.
const ROL_DA_97 = [
  "controle: funcoes de public visiveis a este papel",
  "painel_inicio: corpo exato (md5)",
  "painel_inicio: assinatura e atributos conhecidos",
  "painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 98 (20261391000000, a foto da devolucao e a pergunta tem teto: ALTER POLICY devolucoes_cliente_insert_policy com o teto de
// 30 fotos soltas por conta, a funcao devolucao__fotos_soltas_da_conta que conta e o CHECK NOT VALID de 500 caracteres em
// questions.question). A 98a prova o estado novo; a 98b a condicao EXATA da 20261175000000, a ausencia da funcao e do CHECK.
// Nenhuma das duas le objeto do bucket nem pergunta.
const ROL_DA_98A = [
  "controle: politicas de storage.objects visiveis a este papel",
  "devolucoes_cliente_insert_policy: INSERT so authenticated, na pasta do cliente e com o teto de 30 fotos soltas (condicao da 20261391000000)",
  "devolucoes: nenhuma outra politica INSERT/ALL alcanca o bucket",
  "questions: CHECK questions_question_ate_500_caracteres (char_length <= 500) existe",
  "devolucao__fotos_soltas_da_conta(uuid, integer): corpo da 20261391000000 (md5), sql STABLE SECURITY INVOKER, search_path fixo, EXECUTE so authenticated e service_role",
];
const ROL_DA_98B = [
  "controle: politicas de storage.objects visiveis a este papel",
  "devolucoes_cliente_insert_policy: INSERT so authenticated, na pasta do cliente, condicao EXATA da 20261175000000",
  "devolucoes: nenhuma outra politica INSERT/ALL alcanca o bucket",
  "questions: question e text e o CHECK de 500 caracteres ainda NAO existe",
  "devolucao__fotos_soltas_da_conta: ainda NAO existe",
];
// Lote 99 reservada para a migration de analytics_events, guardada no ramo fix-199-abuso-do-banco ate o dono aprovar.
// Lote 100 (20261391200000, o Financeiro descreve a venda do balcao como o app mostra: fin__movimentos redefinida, so a coluna
// descricao). A 100a e a 100b tem o mesmo rol; a 100a espera o corpo da 20261391200000 e a 100b o da 20261177000000.
const ROL_DA_100 = [
  "controle: funcoes de public visiveis a este papel",
  "fin__movimentos: corpo exato (md5)",
  "fin__movimentos: assinatura e atributos conhecidos (sql, STABLE, SECURITY INVOKER, search_path=public, uma so)",
  "fin__movimentos: sem EXECUTE para PUBLIC, anon ou authenticated",
];
// Lote 101 (20261392000000, a lista de clientes nao repete nem esconde ninguem entre as paginas: get_admin_customers_paged
// redefinida, so o desempate pelo id no ORDER BY). A 101a e a 101b tem o mesmo rol; a 101a espera o corpo da 20261392000000 e
// a 101b o da 20261230000000.
const ROL_DA_101 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_customers_paged: corpo exato (md5)",
  "get_admin_customers_paged: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, extensions, uma so)",
  "get_admin_customers_paged: EXECUTE so authenticated e service_role (sem PUBLIC nem anon)",
];
// Lote 102 (20261392100000, a busca do CRM acha o numero colado com o +55: crm_clientes redefinida, so o corte do 55 nos
// digitos da busca). A 102a e a 102b tem o mesmo rol; a 102a espera o corpo da 20261392100000 e a 102b o da 20261231000000.
const ROL_DA_102 = [
  "controle: funcoes de public visiveis a este papel",
  "crm_clientes: corpo exato (md5)",
  "crm_clientes: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "crm_clientes: EXECUTE so authenticated e service_role (sem PUBLIC nem anon)",
];
// Lote 103 (20261393000000, o PIX pago no ultimo minuto nao perde o pedido: expirar_pedidos_vencidos redefinida, so a folga de
// 10 minutos do PIX com cobranca na vaga). A 103a e a 103b tem o mesmo rol; a 103a espera o corpo da 20261393000000 e a 103b o
// da 20261186000000.
const ROL_DA_103 = [
  "controle: funcoes de public visiveis a este papel",
  "expirar_pedidos_vencidos: corpo exato (md5)",
  "expirar_pedidos_vencidos: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)",
  "expirar_pedidos_vencidos: sem EXECUTE para PUBLIC, anon nem authenticated",
];
// Lote 104 (20261393100000, o balcao diz "inativo" para a variacao desligada: buscar_por_codigo_barras redefinida, so a busca da
// variacao desligada no fim). A 104a e a 104b tem o mesmo rol; a 104a espera o corpo da 20261393100000 e a 104b o da 20261381000000.
const ROL_DA_104 = [
  "controle: funcoes de public visiveis a este papel",
  "buscar_por_codigo_barras: corpo exato (md5)",
  "buscar_por_codigo_barras: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=pg_catalog, pg_temp, uma so)",
  "buscar_por_codigo_barras: EXECUTE so authenticated e service_role (sem PUBLIC nem anon)",
];
// Lote 106 (20261394000000, o pedido de visitante na entrega tem freio: create_marketplace_order_v23 e v24 ganham o teto de 10
// unidades, o teto de 10 pedidos pendentes de visitante por loja e a recusa do p_address_id sem sessao). A 106a e a 106b tem o
// mesmo rol; a 106a espera os corpos da 20261394000000 e a 106b os da 20261350000000 (v23) e 20261384000000 (v24).
const ROL_DA_106 = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo exato (md5)",
  "create_marketplace_order_v23: o corpo traz o freio do visitante (uma vez)",
  "create_marketplace_order_v23: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "create_marketplace_order_v23: EXECUTE para anon, authenticated e service_role, sem PUBLIC",
  "create_marketplace_order_v24: corpo exato (md5)",
  "create_marketplace_order_v24: o corpo traz o freio do visitante (uma vez)",
  "create_marketplace_order_v24: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "create_marketplace_order_v24: EXECUTE para anon, authenticated e service_role, sem PUBLIC",
];
// Lote 107 (20261394100000, a lista de recomendacoes do produto tem teto: get_product_recommendations limita p_limit a 50 e trata NULL
// como o padrao 4). A 107a e a 107b tem o mesmo rol; a 107a espera o corpo da 20261394100000 e a 107b o da 20261160000000.
const ROL_DA_107 = [
  "controle: funcoes de public visiveis a este papel",
  "get_product_recommendations: corpo exato (md5)",
  "get_product_recommendations: o corpo traz o teto do limite (uma vez)",
  "get_product_recommendations: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, SETOF produtos; anon, authenticated e service_role, sem PUBLIC)",
];
// Lote 108 (20261395000000, a busca de devolucao acha o numero do pedido). A 108a e a 108b tem o mesmo rol; a 108a espera o corpo da 20261395000000 e a 108b o vigente de antes.
const ROL_DA_108 = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucoes_listar: corpo exato (md5)",
  "admin_devolucoes_listar: o corpo traz a busca pelo numero do pedido (uma vez)",
  "admin_devolucoes_listar: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, STABLE, retorno jsonb; authenticated e service_role, sem anon e sem PUBLIC)",
];
// Lote 109 (20261395100000, a grade antiga nao ressuscita variacao excluida). A 109a e a 109b tem o mesmo rol; a 109a espera o corpo da 20261395100000 e a 109b o vigente de antes.
const ROL_DA_109 = [
  "controle: funcoes de public visiveis a este papel",
  "salvar_produto_com_grade: corpo exato (md5)",
  "salvar_produto_com_grade: o corpo traz a recusa de ressuscitar variacao (uma vez)",
  "salvar_produto_com_grade: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb; authenticated e service_role, sem anon e sem PUBLIC)",
];
// Lote 110 (20261395200000, a conclusao da devolucao tranca na mesma ordem da compra). A 110a e a 110b tem o mesmo rol; a 110a espera o corpo da 20261395200000 e a 110b o vigente de antes.
const ROL_DA_110 = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_concluir: corpo exato (md5)",
  "admin_devolucao_concluir: o corpo traz a ordem global das travas (uma vez)",
  "admin_devolucao_concluir: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb; authenticated e service_role, sem anon e sem PUBLIC)",
];
// Lote 111 (20261394200000, a v23 recusa o pagamento pelo app: create_marketplace_order_v23 ganha o trecho 0-ter). A 111a e a 111b tem o mesmo rol de 5 linhas;
// a 111a espera o corpo da 20261394200000 e a 111b o vigente de antes (o da 20261394000000). A ultima linha e' INFORMATIVA (a contagem de pedidos pelo app presos;
// esperado = vivo, nunca reprova).
const ROL_DA_111 = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo exato (md5)",
  "create_marketplace_order_v23: o corpo traz a recusa do pagamento pelo app (uma vez)",
  "create_marketplace_order_v23: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid; anon, authenticated e service_role, sem PUBLIC)",
  "informativo: pedidos pelo app presos (online, pending, sem payment_status)",
];
// Lote 112 (20261396000000, cada conta tem no maximo 10 aparelhos com aviso ligado: funcao push_inscricoes_limite_por_conta e gatilho
// tr_push_inscricoes_limite_por_conta em push_subscriptions, objetos NOVOS). A 112a prova o estado novo; a 112b a ausencia dos dois e
// o que o gatilho precisa (colunas, RLS e rls_admin_atual). Nenhuma das duas le inscricao.
const ROL_DA_112A = [
  "controle: funcoes de public visiveis a este papel",
  "push_inscricoes_limite_por_conta: corpo exato (md5)",
  "push_inscricoes_limite_por_conta: uma so, atributos conhecidos (SECURITY DEFINER, plpgsql, VOLATILE, retorno trigger, search_path=public) e fechada a PUBLIC, anon, authenticated e service_role",
  "push_subscriptions: gatilho tr_push_inscricoes_limite_por_conta BEFORE INSERT por linha, ligado, sem WHEN, chamando a funcao",
];
const ROL_DA_112B = [
  "controle: catalogo publico visivel",
  "push_inscricoes_limite_por_conta e tr_push_inscricoes_limite_por_conta: ainda NAO existem",
  "push_subscriptions: endpoint text e user_id uuid existem e a tabela tem RLS ligada",
  "rls_admin_atual() existe, devolve boolean e e a porta do administrador de agora (a excecao do gatilho depende dela)",
];
// Lote 113 (20261396100000, a pergunta do produto nasce com a data de agora: funcao pergunta_nasce_com_a_data_de_agora e gatilho
// tr_pergunta_nasce_com_a_data_de_agora em questions, objetos NOVOS). A 113a prova o estado novo; a 113b a ausencia dos dois e o que o
// gatilho precisa (a coluna, a RLS e rls_admin_atual). Nenhuma das duas le pergunta.
const ROL_DA_113A = [
  "controle: funcoes de public visiveis a este papel",
  "pergunta_nasce_com_a_data_de_agora: corpo exato (md5)",
  "pergunta_nasce_com_a_data_de_agora: uma so, atributos conhecidos (SECURITY DEFINER, plpgsql, VOLATILE, retorno trigger, search_path=public) e fechada a PUBLIC, anon, authenticated e service_role",
  "questions: gatilho tr_pergunta_nasce_com_a_data_de_agora BEFORE INSERT por linha, ligado, sem WHEN, chamando a funcao",
];
const ROL_DA_113B = [
  "controle: catalogo publico visivel",
  "pergunta_nasce_com_a_data_de_agora e tr_pergunta_nasce_com_a_data_de_agora: ainda NAO existem",
  "questions: created_at timestamptz existe e a tabela tem RLS ligada",
  "rls_admin_atual() existe, devolve boolean e e a porta do administrador de agora (a excecao do gatilho depende dela)",
];
// Lote 114 (20261396200000, o texto da avaliacao tem teto no banco: CHECK reviews_comment_ate_1000_caracteres em reviews, objeto NOVO). A 114a
// prova a restricao (NOT VALID ou ja validada) e que nao ha outro CHECK concorrente sobre a coluna; a 114b a ausencia dela. Nenhuma das duas le avaliacao.
const ROL_DA_114A = [
  "controle: catalogo publico visivel",
  "reviews: CHECK reviews_comment_ate_1000_caracteres (char_length(comment) <= 1000) existe",
  "reviews: so existe UM CHECK sobre a coluna comment (nenhum outro teto concorrente)",
];
const ROL_DA_114B = [
  "controle: catalogo publico visivel",
  "reviews: comment e text e o CHECK reviews_comment_ate_1000_caracteres ainda NAO existe",
  "reviews: nenhum outro CHECK limita a coluna comment hoje (o teto da tela, 1000, ainda nao esta no banco)",
];
// Lote 115 (20261397000000, o desconto do cupom de porcentagem e' arredondado ao centavo: create_marketplace_order_v23/v24 e validate_coupon_secure_v2 trocam SO a linha da
// conta do desconto percentual). A 115a e a 115b tem o mesmo rol de 13 linhas; a 115a espera os corpos da 20261397000000 e a 115b os vigentes de antes (v23 da 20261394200000,
// v24 da 20261394000000, validate da 20261208000000).
const ROL_DA_115 = [
  "controle: funcoes de public visiveis a este papel",
  "create_marketplace_order_v23: corpo exato (md5)",
  "create_marketplace_order_v23: o corpo traz o desconto de porcentagem arredondado ao centavo (uma vez)",
  "create_marketplace_order_v23: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "create_marketplace_order_v23: EXECUTE para anon, authenticated e service_role, sem PUBLIC",
  "create_marketplace_order_v24: corpo exato (md5)",
  "create_marketplace_order_v24: o corpo traz o desconto de porcentagem arredondado ao centavo (uma vez)",
  "create_marketplace_order_v24: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)",
  "create_marketplace_order_v24: EXECUTE para anon, authenticated e service_role, sem PUBLIC",
  "validate_coupon_secure_v2: corpo exato (md5)",
  "validate_coupon_secure_v2: o corpo traz o desconto de porcentagem arredondado ao centavo (uma vez)",
  "validate_coupon_secure_v2: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb)",
  "validate_coupon_secure_v2: EXECUTE para authenticated, sem PUBLIC",
];
// Lote 116 (20261398000000, o Inicio compara o mes anterior ate a mesma hora: painel_inicio redefinida, so a condicao de receita_mes_anterior). A 116a e a 116b
// tem o mesmo rol de 4 linhas; a 116a espera o corpo da 20261398000000 e a 116b o da 20261390000000.
const ROL_DA_116 = [
  "controle: funcoes de public visiveis a este papel",
  "painel_inicio: corpo exato (md5)",
  "painel_inicio: assinatura e atributos conhecidos",
  "painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 117 (20261399000000, as visitas da loja contam pelo porteiro: tabela visitas_por_dia, a escrita contar_entrada e a leitura crm_visitas). A 117a e a 117b
// nao se parecem: a 117a prova o que ficou (so catalogo, nenhuma linha da tabela e' lida); a 117b prova a ausencia e as premissas. A 117a negativa (antes do
// apply) responde "nao" em tudo menos no controle, nunca erro.
const ROL_DA_117A = [
  "controle: catalogo publico visivel",
  "contar_entrada: uma so, com o corpo da 20261399000000 (md5)",
  "contar_entrada: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path fixo e lock_timeout de 100ms, retorna void) e EXECUTE so para anon e service_role (authenticated e PUBLIC nada)",
  "crm_visitas: uma so, com o corpo da 20261399000000 (md5)",
  "crm_visitas: atributos de sempre (SECURITY DEFINER, plpgsql, STABLE, search_path fixo, retorna jsonb) e EXECUTE so para authenticated e service_role (anon e PUBLIC nada)",
  "visitas_por_dia: tabela comum com RLS ligada sem FORCE e nenhuma politica",
  "visitas_por_dia: nenhum privilegio para anon, authenticated, service_role e PUBLIC (tabela e coluna)",
  "visitas_por_dia: as 3 colunas com o tipo certo, default 0, chave primaria (dia, canal) e os dois CHECK (5 canais e contagem >= 0)",
];
const ROL_DA_117B = [
  "controle: catalogo publico visivel",
  "visitas_por_dia, contar_entrada e crm_visitas: ainda NAO existem",
  "fin__hoje() devolve date e is_admin() e is_admin_atual() devolvem boolean",
  "os papeis anon, authenticated e service_role existem",
];
// Lote 118 (20261399100000, o nome do perfil e o WhatsApp tem teto no banco: tres CHECKs NOT VALID, profiles.full_name e public_profiles.full_name ate 120 e profiles.whatsapp ate 20, objeto NOVO).
// A 118a prova as tres restricoes (NOT VALID ou ja validadas) e que nao ha outro CHECK concorrente sobre as colunas; a 118b a ausencia delas. Nenhuma das duas le perfil.
const ROL_DA_118A = [
  "controle: catalogo publico visivel",
  "profiles: CHECK profiles_full_name_ate_120_caracteres (char_length(full_name) <= 120) existe",
  "public_profiles: CHECK public_profiles_full_name_ate_120_caracteres (char_length(full_name) <= 120) existe",
  "profiles: CHECK profiles_whatsapp_ate_20_caracteres (char_length(whatsapp) <= 20) existe",
  "so existe UM CHECK sobre cada coluna (full_name em profiles e em public_profiles, whatsapp em profiles): nenhum teto concorrente",
];
const ROL_DA_118B = [
  "controle: catalogo publico visivel",
  "profiles.full_name, profiles.whatsapp e public_profiles.full_name sao text e nenhum dos tres CHECKs de tamanho existe ainda",
  "nenhum outro CHECK limita full_name ou whatsapp hoje (o teto de 120 e o de 20 ainda nao estao no banco)",
];
// Lote 119 (20261399200000 + 20261399300000, a busca de produtos do painel acha por palavras e o estorno em andamento fica fora do vencido: get_admin_products_paged,
// painel_inicio e fin_resumo redefinidas). A 119a e a 119b tem o MESMO rol de 10 linhas (controle e, para cada uma das tres funcoes, corpo exato (md5), atributos e ACL);
// a 119a espera os tres corpos das migrations novas e a 119b os tres vigentes (20261385000000, 20261398000000 e 20261199000000).
const ROL_DA_119 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_products_paged: corpo exato (md5)",
  "get_admin_products_paged: assinatura e atributos conhecidos",
  "get_admin_products_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  "painel_inicio: corpo exato (md5)",
  "painel_inicio: assinatura e atributos conhecidos",
  "painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  "fin_resumo: corpo exato (md5)",
  "fin_resumo: assinatura e atributos conhecidos",
  "fin_resumo: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 120 (20261399400000, a cliente e avisada no sino quando a loja responde a avaliacao dela: reply_review_atomic, as duas sobrecargas, redefinidas). A 120a e a 120b tem o MESMO rol
// de 8 linhas (controle, as duas sobrecargas e, para cada uma, corpo exato (md5), atributos e ACL); a 120a espera os dois corpos da migration nova e a 120b os dois vigentes
// (os da 20261360000000).
const ROL_DA_120 = [
  "controle: funcoes de public visiveis a este papel",
  "reply_review_atomic: exatamente duas sobrecargas",
  "reply_review_atomic(uuid,text): corpo exato (md5)",
  "reply_review_atomic(uuid,text): assinatura e atributos conhecidos",
  "reply_review_atomic(uuid,text): EXECUTE authenticated, sem PUBLIC ou anon",
  "reply_review_atomic(uuid,text,uuid): corpo exato (md5)",
  "reply_review_atomic(uuid,text,uuid): assinatura e atributos conhecidos",
  "reply_review_atomic(uuid,text,uuid): EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 121 (20261399500000, as estrelas do produto aparecem na vitrine: funcao avaliacao_atualiza_a_nota_do_produto e gatilho tr_avaliacao_atualiza_a_nota_do_produto em reviews, objeto NOVO).
// A 121a prova a funcao (md5, trava antes de ler, atributos, EXECUTE fechado) e o gatilho; a 121b a ausencia dos dois e as colunas, tipos e restricao de que o apply depende. Nenhuma le avaliacao nem produto.
const ROL_DA_121A = [
  "controle: funcoes de public visiveis a este papel",
  "avaliacao_atualiza_a_nota_do_produto: corpo e o da 20261399500000 (md5)",
  "avaliacao_atualiza_a_nota_do_produto: o corpo trava a linha do produto antes de ler as publicadas e nunca recusa",
  "avaliacao_atualiza_a_nota_do_produto: atributos de sempre (SECURITY DEFINER, VOLATILE, retorna trigger, search_path=public, lock_timeout=500ms)",
  "avaliacao_atualiza_a_nota_do_produto: EXECUTE fechado a PUBLIC, anon, authenticated e service_role",
  "tr_avaliacao_atualiza_a_nota_do_produto: AFTER INSERT OR DELETE OR UPDATE OF status, rating, product_id por linha em public.reviews, ligado, sem WHEN",
];
const ROL_DA_121B = [
  "controle: funcoes de public visiveis a este papel",
  "avaliacao_atualiza_a_nota_do_produto: a funcao ainda NAO existe",
  "tr_avaliacao_atualiza_a_nota_do_produto: o gatilho ainda NAO existe",
  "reviews: product_id, rating e status com os tipos de sempre",
  "produtos: id, rating e review_count com os tipos de sempre",
  "reviews_status_check: o CHECK de status cita publicada (20261031000000)",
];
// Lote 122 (20261399600000, o resultado credita o custo da devolucao de venda de outro mes: fin_dre redefinida, sem objeto novo). A 122a e a 122b tem o MESMO rol de 4 linhas (controle, corpo exato (md5),
// atributos e ACL); a 122a espera o corpo da migration nova e a 122b o vigente (o da 20261382000000). Nenhuma le linha financeira nem chama a fin_dre.
const ROL_DA_122 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_dre: corpo exato (md5)",
  "fin_dre: assinatura e atributos conhecidos",
  "fin_dre: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 123 (20261399700000, o painel de avaliacoes filtra o que esta em moderacao: get_admin_reviews_paged ganha p_status e TROCA de assinatura, de 4 para 5 argumentos, DROP da antiga e CREATE da
// nova). A 123a e a 123b tem o MESMO rol de 4 linhas (controle, corpo exato (md5), assinatura e atributos - inclusive "uma unica assinatura com esse nome" - e ACL); a 123a espera a funcao de 5
// argumentos com o corpo da migration nova e a 123b a de 4 com o corpo vigente (o da 20261381000000). Nenhuma le avaliacao nem chama a get_admin_reviews_paged.
const ROL_DA_123 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_reviews_paged: corpo exato (md5)",
  "get_admin_reviews_paged: assinatura e atributos conhecidos",
  "get_admin_reviews_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 124 (20261399800000, as recomendacoes do produto contam o estoque das variacoes: get_product_recommendations julga o estoque pela soma das variacoes ativas, a regra da vitrine). A 124a e a
// 124b tem o MESMO rol de 4 linhas (controle, corpo exato (md5), o corpo conta o estoque das variacoes ativas uma vez, e assinatura unica, atributos e ACL); a 124a espera o corpo da migration nova e a
// 124b o vigente de antes (o da 20261394100000). Nenhuma le produto nem chama a get_product_recommendations.
const ROL_DA_124 = [
  "controle: funcoes de public visiveis a este papel",
  "get_product_recommendations: corpo exato (md5)",
  "get_product_recommendations: o corpo conta o estoque das variacoes ativas (uma vez)",
  "get_product_recommendations: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, SETOF produtos; anon, authenticated e service_role, sem PUBLIC)",
];
// Lote 125 (20261399900000, a busca de Pedidos acha o telefone colado com o +55: get_admin_orders_paged corta o 55 dos digitos da busca com 12 ou 13 digitos que comecam por 55). A 125a e a 125b tem o
// MESMO rol de 4 linhas (controle, corpo exato (md5), o corpo corta o 55 uma vez, e assinatura unica, atributos e ACL); a 125a espera o corpo da migration nova e a 125b o vigente de antes (o da
// 20261387000000). Nenhuma le pedido nem chama a get_admin_orders_paged.
const ROL_DA_125 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_orders_paged: corpo exato (md5)",
  "get_admin_orders_paged: o corpo corta o 55 do telefone colado (uma vez)",
  "get_admin_orders_paged: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, extensions, plpgsql, VOLATILE, retorno jsonb; authenticated e service_role, sem anon e sem PUBLIC)",
];
// Lote 126 (20261399910000, a busca de devolucao ignora o acento: admin_devolucoes_listar compara protocolo e nome do cliente com public.f_unaccent nos dois lados). A 126a e a 126b tem o MESMO rol de 4
// linhas; a 126a espera o corpo da migration nova e a 126b o vigente de antes (o da 20261395000000). Nenhuma le dado nem chama a admin_devolucoes_listar.
const ROL_DA_126 = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucoes_listar: corpo exato (md5)",
  "admin_devolucoes_listar: o corpo traz a busca sem acento do protocolo e do nome (uma vez)",
  "admin_devolucoes_listar: uma assinatura so, atributos e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, STABLE, retorno jsonb; authenticated e service_role, sem anon e sem PUBLIC)",
];
// Lote 127 (20261399920000, o sino do pedido vencido fala do vencimento: notifica_cliente_de_mudanca_de_status ganha o aviso do prazo do pagamento no ramo 'cancelled'). A 127a e a 127b tem o MESMO rol de
// 4 linhas; a 127a espera o corpo da migration nova e a 127b o vigente de antes (o da 20261233000000). Nenhuma le pedido nem notificacao e nenhuma dispara a trigger.
const ROL_DA_127 = [
  "controle: funcoes de public visiveis a este papel",
  "notifica_cliente_de_mudanca_de_status: corpo exato (md5)",
  "notifica_cliente_de_mudanca_de_status: o corpo traz o aviso do pedido vencido (uma vez)",
  "notifica_cliente_de_mudanca_de_status: uma assinatura so, atributos, trigger e EXECUTE de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno trigger; tr_pedido_avisa_o_cliente AFTER UPDATE OF status por linha; EXECUTE aberto por heranca do PUBLIC)",
];
// Lote 128 (20261399930000, o caixa e a conta recusam valor que nao e numero: fin_caixa_abrir e fin_conta_salvar ganham a recusa de NaN/infinito/acima do teto antes de escrever). A 128a e a 128b tem o MESMO
// rol de 7 linhas (controle e, para cada funcao, o md5, os atributos e a ACL); a 128a espera os corpos da migration nova e a 128b os vigentes de antes (20261370000000 e 20261199000000). So catalogo: nenhuma
// le linha financeira.
const ROL_DA_128 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_caixa_abrir: corpo exato (md5)",
  "fin_caixa_abrir: assinatura e atributos conhecidos",
  "fin_caixa_abrir: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_conta_salvar: corpo exato (md5)",
  "fin_conta_salvar: assinatura e atributos conhecidos",
  "fin_conta_salvar: EXECUTE authenticated, sem PUBLIC ou anon",
];
// 129b: medicao ANTES, so catalogo. Sem 129a ou liberacao de apply neste lote.
const ROL_DA_129B = [
  "controle: funcoes de public visiveis a este papel",
  "avancar_status_do_pedido: corpo exato (md5)",
  "avancar_status_do_pedido: assinatura e atributos conhecidos",
  "avancar_status_do_pedido: EXECUTE so authenticated, sem PUBLIC, anon ou service_role",
  "pedido__mudar_status: corpo exato (md5)",
  "pedido__mudar_status: assinatura e atributos conhecidos",
  "pedido__mudar_status: sem EXECUTE para PUBLIC, anon, authenticated ou service_role",
  "cancelar_pedido_com_cobranca: corpo exato (md5)",
  "cancelar_pedido_com_cobranca: assinatura e atributos conhecidos",
  "cancelar_pedido_com_cobranca: EXECUTE so service_role, sem PUBLIC, anon ou authenticated",
  "is_admin_atual(): existe",
  "cancelar_pedido_na_etapa: ausente em todas as assinaturas",
  "cancelar_pedido_com_cobranca_na_etapa: ausente em todas as assinaturas",
  "marketplace_orders.payment_status: coluna existe",
  "marketplace_orders.status: coluna existe",
  "marketplace_orders.user_id: coluna existe",
  "marketplace_orders.stock_returned_at: coluna existe",
  "marketplace_orders.estorno_manual_registrado_em: coluna existe",
];
// Lote 135 (20261399970000, o ranking de lucro desconta a devolucao e o estorno: get_admin_analytics_v2 redefinida, sem objeto novo). A 135a e a 135b tem o MESMO rol de 4 linhas (controle, corpo exato (md5),
// atributos e ACL); a 135a espera o corpo da migration nova e a 135b o vigente de antes (o da 20261251000000). So catalogo: nenhuma le pedido, devolucao ou estorno e nenhuma chama a funcao.
const ROL_DA_135 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: corpo exato (md5)",
  "get_admin_analytics_v2: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno json, um argumento)",
  "get_admin_analytics_v2: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
];
// Lote 149 (20261399940000, o cadastro cria o perfil em toda loja: o gatilho on_auth_user_created de auth.users, que a Savy clonada do baseline nunca teve, mais o reparo de quem se cadastrou sem perfil).
// A 149a (6 linhas) prova o gatilho como desenhado (estrutura do catalogo), ligado, sem concorrente, a funcao SECURITY DEFINER e que nenhum usuario de cliente de tamanho valido esta sem perfil (so uma
// CONTAGEM); a 149b (3 linhas) prova o estado de antes (gatilho ausente). Nenhuma devolve nome, telefone, CPF ou e-mail.
const ROL_DA_149A_PERFIL = [
  "controle: catalogo publico visivel",
  "auth.users: gatilho on_auth_user_created existe, AFTER INSERT por linha, chama public.handle_new_user(), sem condicao nem lista de colunas",
  "auth.users: o gatilho on_auth_user_created esta LIGADO (nao desabilitado)",
  "public.handle_new_user() existe, devolve trigger e e SECURITY DEFINER",
  "so existe UM gatilho em auth.users que chama handle_new_user: nenhum concorrente",
  "nenhum usuario de cliente (papel customer ou sem papel, nome ate 120 e telefone ate 20) esta sem perfil",
];
const ROL_DA_149B_PERFIL = [
  "controle: catalogo publico visivel",
  "auth.users tem id, raw_user_meta_data e raw_app_meta_data; profiles tem id, full_name, whatsapp, cpf e role; handle_new_user() existe (trigger, SECURITY DEFINER)",
  "nenhum gatilho on_auth_user_created existe ainda em auth.users",
];
// Lote 140 (20261399980000, as listas de Produtos, Pedidos e Cancelados do painel nao repetem nem escondem ninguem entre as paginas: get_admin_products_paged, get_admin_orders_paged e
// get_admin_orders_cancelados_recentes redefinidas, sem objeto novo). A 140a e a 140b tem o MESMO rol de 10 linhas (controle e, para cada funcao, corpo exato (md5), atributos e ACL); a 140a espera os
// corpos da migration nova e a 140b os vigentes de antes (os da 20261399200000, 20261399900000 e 20261380000000). So catalogo: nenhuma le produto, pedido ou cliente e nenhuma chama as funcoes.
const ROL_DA_140 = [
  "controle: funcoes de public visiveis a este papel",
  ...[
    "get_admin_products_paged",
    "get_admin_orders_paged",
    "get_admin_orders_cancelados_recentes",
  ].flatMap((fn) => [
    `${fn}: corpo exato (md5)`,
    `${fn}: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, extensions, uma so)`,
    `${fn}: EXECUTE so authenticated e service_role (sem PUBLIC nem anon)`,
  ]),
];
// Lote 141 (20261399985000, o grafico do Financeiro soma so as contas ativas: fin_resumo redefinida, sem objeto novo). A 141a e a 141b tem o MESMO rol de 5 linhas (controle; de fin_resumo, corpo exato (md5), atributos
// e ACL; e o corpo exato de fin__saldos, cuja conta o corpo novo repete); a 141a espera o corpo da migration nova e a 141b o vigente de antes (o da 20261399300000). So catalogo: nenhuma le conta, lancamento ou
// pedido e nenhuma chama as funcoes.
const ROL_DA_141 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_resumo: corpo exato (md5)",
  "fin_resumo: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "fin_resumo: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin__saldos: corpo exato (md5)",
];
// Lote 142 (20261399990000, o CRM nao duplica o comprador quando o WhatsApp vem com e sem o 55: crm__vendas redefinida, sem objeto novo). A 142a e a 142b tem o MESMO rol de 4 linhas (controle,
// corpo exato (md5), atributos e ACL); a 142a espera o corpo da migration nova e a 142b o vigente de antes (o da 20261178000000). So catalogo: nenhuma le pedido, perfil ou cliente e nenhuma chama a funcao.
const ROL_DA_142 = [
  "controle: funcoes de public visiveis a este papel",
  "crm__vendas: corpo exato (md5)",
  "crm__vendas: assinatura e atributos conhecidos (sql, STABLE, SECURITY INVOKER, search_path=public, uma so)",
  "crm__vendas: sem EXECUTE para PUBLIC, anon ou authenticated",
];
// Lote 143 (20261399991000, repetir a devolucao que falhou nao paga duas vezes: funcao solicitar_estorno_repetindo e tabela order_refund_repeticao, objetos NOVOS). A 143a prova o estado novo
// (corpo exato, atributos, EXECUTE so do authenticated, tabela so do servidor com PK/UNIQUE/CASCADE); a 143b prova a ausencia dos dois e o que a funcao nova chama (as duas portas de admin, a regra
// unica "pode ter saido" e a conta do saldo, com o corpo da 20261241000000). So catalogo: nenhuma le devolucao, pedido ou marca e nenhuma chama a funcao.
const ROL_DA_143A = [
  "controle: funcoes de public visiveis a este papel",
  "solicitar_estorno_repetindo: corpo exato (md5)",
  "solicitar_estorno_repetindo: uma so, atributos conhecidos (SECURITY DEFINER, plpgsql, VOLATILE, retorno jsonb, search_path=public) e EXECUTE so do authenticated (nem PUBLIC, anon ou service_role)",
  "order_refund_repeticao: so do servidor (RLS ligada, nenhuma policy, nenhum acesso de PUBLIC, anon, authenticated e service_role)",
  "order_refund_repeticao: tres colunas (refund_id, nova_refund_id, created_at), PK em refund_id, UNIQUE em nova_refund_id e duas chaves estrangeiras ON DELETE CASCADE",
];
const ROL_DA_143B = [
  "controle: catalogo publico visivel",
  "solicitar_estorno_repetindo e order_refund_repeticao: ainda NAO existem",
  "order_refund__pode_ter_saido e pedido__saldo_a_estornar: corpo da 20261241000000 (md5), o que a funcao nova chama",
  "is_admin() e is_admin_atual() existem; order_refund_prova existe e devolucoes tem refund_id (uuid)",
];
// Lote 144 (20261399992000, o item que a lojista marcou "Nao veio" pode ser devolvido de novo: o corpo de TRES funcoes muda, nenhuma ACL, nenhuma tabela). A 144a prova o estado novo (o md5 exato dos tres
// corpos e atributos/ACL conhecidos); a 144b prova a base vigente (os corpos da 20261199000000 e da 20261175000000). So catalogo: nenhuma le devolucao, pedido ou item e nenhuma chama as funcoes.
const ROL_DA_144A = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_elegibilidade: corpo exato (md5)",
  "solicitar_devolucao: corpo exato (md5)",
  "devolucao_detalhe: corpo exato (md5)",
  "as tres: uma so de cada nome, atributos conhecidos (SECURITY DEFINER, plpgsql, volatilidade, retorno jsonb, search_path=public) e EXECUTE so do authenticated (nem PUBLIC nem anon)",
];
const ROL_DA_144B = [...ROL_DA_144A];
// Lote 145 (20261399993000, o CRM e a lista de clientes nao contam a mesma pessoa duas vezes: o corpo de DUAS funcoes muda, nenhuma ACL, nenhuma tabela). A 145a prova o estado novo (o md5 exato dos
// dois corpos e atributos/ACL conhecidos); a 145b prova a base vigente (os corpos da 20261183000000 e da 20261392000000). So catalogo: nenhuma le perfil, endereco, pedido ou cliente e nenhuma chama as funcoes.
const ROL_DA_145 = [
  "controle: funcoes de public visiveis a este papel",
  "crm__nunca_comprou: corpo exato (md5)",
  "get_admin_customers_paged: corpo exato (md5)",
  "crm__nunca_comprou: uma so, atributos conhecidos (sql, STABLE, SECURITY INVOKER, search_path=public) e sem EXECUTE para PUBLIC, anon ou authenticated",
  "get_admin_customers_paged: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, extensions) e EXECUTE so de authenticated e service_role (nem PUBLIC nem anon)",
];
// Lote 155 (20261403000000, o total comprado do cliente e o mesmo no CRM, na lista e na ficha: o corpo de DUAS funcoes muda, nenhuma ACL, nenhuma tabela). A 155a prova o estado novo (o md5 exato dos
// dois corpos e atributos/ACL conhecidos); a 155b prova a base vigente (o corpo da lista da 20261399993000 e o da ficha da 20261199000000). So catalogo: nenhuma le perfil, endereco, pedido ou cliente e nenhuma chama as funcoes.
const ROL_DA_155 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_customers_paged: corpo exato (md5)",
  "get_admin_user_detail: corpo exato (md5)",
  "get_admin_customers_paged: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, extensions) e EXECUTE so de authenticated e service_role (nem PUBLIC nem anon)",
  "get_admin_user_detail: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE so de authenticated e service_role (nem PUBLIC nem anon)",
];
// Lote 146 (20261399994000, o item "Nao veio" fica com a cliente no ranking de lucro: get_admin_analytics_v2 redefinida pela segunda vez, sem objeto novo). A 146a e a 146b tem o MESMO rol de 4 linhas
// da 135 (controle, corpo exato (md5), atributos e ACL); a 146a espera o corpo desta migration e a 146b o vigente de antes (o da 20261399970000). So catalogo: nenhuma le pedido, devolucao ou estorno e nenhuma chama a funcao.
const ROL_DA_146 = [...ROL_DA_135];
// Lote 147 (20261399995000, o lucro do ranking casa com o Financeiro, pedido a pedido: get_admin_analytics_v2 redefinida pela terceira vez, sem objeto novo). A 147a e a 147b tem o MESMO rol de 4 linhas
// da 135 e da 146; a 147a espera o corpo desta migration e a 147b o vigente de antes (o da 20261399994000). So catalogo: nenhuma le pedido, devolucao ou estorno e nenhuma chama a funcao.
const ROL_DA_147 = [...ROL_DA_135];
// Lote 148 (20261399996000, o painel de avaliacoes filtra o que esta sem resposta: get_admin_reviews_paged, a MESMA assinatura de 5 argumentos, ganha o terceiro valor de p_status; sem objeto novo).
// A 148a e a 148b tem o MESMO rol de 4 linhas da 123; a 148a espera o corpo desta migration e a 148b o vigente de antes (o da 20261399700000). So catalogo: nenhuma le avaliacao nem chama a funcao.
const ROL_DA_148 = [...ROL_DA_123];
// Lote 150 (20261399997000, o pedido guarda quem vai receber: create_marketplace_order_v23 e v24 ganham UMA chave na copia do endereco, user_addresses.recipient_name; sem objeto novo).
// A 150a e a 150b tem o MESMO rol de 9 linhas (controle e, para cada funcao, corpo exato (md5), a chave nova uma vez, atributos e ACL); a 150a espera os corpos da migration nova e a 150b os vigentes de
// antes (os da 20261397000000). So catalogo: nenhuma le pedido, endereco nem cliente e nenhuma chama as funcoes.
const ROL_DA_150 = [
  "controle: funcoes de public visiveis a este papel",
  ...["create_marketplace_order_v23", "create_marketplace_order_v24"].flatMap(
    (f) => [
      `${f}: corpo exato (md5)`,
      `${f}: o corpo copia o nome de quem vai receber (uma vez)`,
      `${f}: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)`,
      `${f}: EXECUTE para anon, authenticated e service_role, sem PUBLIC`,
    ],
  ),
];
// Lote 150c/150d (20261399998000, a loja recebe o plano por uma porta unica: a tabela da chave assinatura_da_loja_chave, a porta assinatura_da_loja_gravar e a guarda do hash assinatura_da_loja_definir_chave).
// A 150c prova o que ficou (so catalogo: NENHUMA linha da chave nem do cartao e' lida e nenhuma funcao e' chamada); a 150d prova a ausencia e as premissas. A 150c negativa (antes do apply) responde "nao"
// em tudo menos no controle, nunca erro.
const ROL_DA_150C = [
  "controle: catalogo publico visivel",
  "assinatura_da_loja_definir_chave: uma so, com o corpo da 20261399998000 (md5)",
  "assinatura_da_loja_definir_chave: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path public e pg_temp, retorna void) e EXECUTE so para service_role (anon, authenticated e PUBLIC nada)",
  "assinatura_da_loja_gravar: uma so, com o corpo da 20261399998000 ou da sucessora 20261590000000 (md5)",
  "assinatura_da_loja_gravar: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path public e pg_temp, retorna jsonb) e EXECUTE so para anon e authenticated (service_role e PUBLIC nada)",
  "assinatura_da_loja_chave: tabela comum com RLS ligada sem FORCE e nenhuma politica",
  "assinatura_da_loja_chave: nenhum privilegio para anon, authenticated, service_role e PUBLIC (tabela e coluna)",
  "assinatura_da_loja_chave: as 3 colunas com o tipo certo, defaults, chave primaria (id) e os dois CHECK (id = 1 e hash de 64 hex minusculos)",
];
const ROL_DA_150D = [
  "controle: catalogo publico visivel",
  "assinatura_da_loja_chave, assinatura_da_loja_definir_chave e assinatura_da_loja_gravar: ainda NAO existem",
  "assinatura_da_loja tem a forma da 20261177000000 (13 colunas) e store_config tem id bigint e store_name text",
  "os papeis anon, authenticated e service_role existem",
];
const ROL_DA_151_BASE = [
  "banners: tabela comum com RLS ligada",
  "banners: image_url text preservada",
];
// Lote 154 (20261402000000, o Inicio mostra o dinheiro a devolver e a margem do Financeiro: painel_inicio redefinida, sem objeto novo). A 154a e a 154b tem o MESMO rol de 5 linhas (controle; de painel_inicio,
// corpo exato (md5), atributos e ACL; e o fin_dre vivo, que o corpo novo le e tem de devolver lucro_liquido e receita_liquida); a 154a espera o corpo da migration nova e a 154b o vigente de antes (o da
// 20261399300000). So catalogo: nenhuma le pedido, devolucao, estorno ou lancamento e nenhuma chama as funcoes.
const ROL_DA_154 = [
  "controle: funcoes de public visiveis a este papel",
  "painel_inicio: corpo exato (md5)",
  "painel_inicio: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  "fin_dre: devolve lucro_liquido e receita_liquida",
];
// Lote 156 (20261404000000, a observacao da inspecao da devolucao so a loja ve: o corpo de devolucao_detalhe muda e authenticated perde a leitura de UMA coluna de public.devolucoes; nenhum objeto novo). A 156a e a 156b
// tem o MESMO rol de 8 linhas (controle; devolucao_detalhe: corpo exato (md5), atributos e ACL; em devolucoes: a leitura da observacao por authenticated, a das outras colunas, anon e PUBLIC sem leitura, service_role com a
// leitura inteira e a RLS ligada); a 156a espera o corpo e o privilegio da migration nova e a 156b o vigente de antes (o da 20261399992000, a439...). So catalogo: nenhuma le devolucao e nenhuma chama a funcao.
const ROL_DA_156 = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_detalhe: corpo exato (md5)",
  "devolucao_detalhe: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, retorno jsonb) e EXECUTE de authenticated, sem PUBLIC nem anon",
  "devolucoes: authenticated le observacao_inspecao",
  "devolucoes: authenticated le as outras colunas (quantas)",
  "devolucoes: anon sem leitura e PUBLIC sem privilegio (tabela e coluna)",
  "devolucoes: service_role le a tabela e a observacao_inspecao",
  "devolucoes: RLS ligada",
];
// Lote 157 (20261405400000): a 157a espera o corpo novo de solicitar_devolucao e a 157b o vigente da 20261399992000.
// Mesmo rol fechado nas duas: so catalogo, sem ler devolucoes nem chamar a funcao.
const ROL_DA_157 = [
  "controle: funcoes de public visiveis a este papel",
  "solicitar_devolucao: corpo exato (md5)",
  "solicitar_devolucao: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, retorno jsonb) e EXECUTE de authenticated, sem PUBLIC nem anon",
];
const ROL_DA_158 = [
  "controle: funcoes de public visiveis a este papel",
  "pedido__mudar_status: corpo exato (md5)",
  "pedido__mudar_status: assinatura, atributos e ACL interna",
];
const ROL_DA_160 = [
  "controle: funcoes de public visiveis a este papel",
  "validate_coupon_secure_v2: corpo exato (md5)",
  "validate_coupon_secure_v2: guarda de desconto zero",
  "validate_coupon_secure_v2: assinatura e ACL esperadas",
];
const ROL_DA_159 = [
  "controle: funcoes de public visiveis a este papel",
  "pedido__mudar_status: corpo exato (md5)",
  "pedido__mudar_status: assinatura e ACL esperadas",
  "pedido__mudar_status_com_etapa: corpo exato (md5)",
  "pedido__mudar_status_com_etapa: assinatura e ACL esperadas",
  "cancelar_pedido_do_painel: corpo exato (md5)",
  "cancelar_pedido_do_painel: assinatura e ACL esperadas",
];
const ROL_DA_162 = [
  "historico da opcao: tabelas, RLS dos itens e colunas de origem",
  "historico da opcao: colunas de destino",
  "historico da opcao: funcao interna",
  "historico da opcao: gatilho de nome ou valor",
];
const ROL_DA_163 = [
  "store_shipping_credentials: anon",
  "store_shipping_credentials: authenticated",
  "store_shipping_credentials: service_role",
  "store_shipping_credentials: postgres",
  "store_shipping_credentials: PUBLIC sem privilegio de tabela ou coluna",
  "store_shipping_credentials: RLS ligada",
];
const ROL_DA_164 = [
  "get_category_analytics: corpo exato (md5)",
  "get_category_analytics: assinatura e atributos conhecidos",
];
const ROL_DO_NOME_PUBLICO = [
  "nome publico: perfil de origem",
  "nome publico: coluna gerada",
  "nome publico: funcao pura",
  "nome publico: vw_reviews_public",
  "nome publico: vw_questions_public",
];
const ROL_DA_166 = [
  "historico da opcao: colunas de destino conhecidas",
  "get_admin_orders_paged: corpo exato (md5)",
  "get_admin_orders_paged: assinatura e atributos conhecidos",
  "get_admin_orders_paged: EXECUTE preservado",
  "get_orders_by_otp_v2: corpo exato (md5)",
  "get_orders_by_otp_v2: assinatura e atributos conhecidos",
  "get_orders_by_otp_v2: EXECUTE preservado",
];
const ROL_DA_167A = [
  "cupom: indice de codigo em maiusculas ausente",
  "cupom: grupos de codigos em colisao",
];
const ROL_DA_167B = ["cupom: indice unico de codigo em maiusculas valido"];
const ROL_DA_168 = [
  "controle: funcoes de public visiveis a este papel",
  "crm__vendas: corpo exato (md5)",
  "crm__vendas: assinatura e atributos conhecidos",
  "crm__vendas: sem EXECUTE para PUBLIC, anon ou authenticated",
  "get_admin_customers_paged: corpo exato (md5)",
  "get_admin_customers_paged: assinatura e atributos conhecidos",
  "get_admin_customers_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
  "get_admin_user_detail: corpo exato (md5)",
  "get_admin_user_detail: assinatura e atributos conhecidos",
  "get_admin_user_detail: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
];
// Lote 180 (20261440000000, a loja guarda o cadastro fiscal e so o dono altera: tabelas fiscal_cadastro e fiscal_cadastro_log e a funcao
// fiscal_cadastro_salvar). A 180a prova o estado novo (9 itens, so catalogo, sem ler linha de tabela alguma). A 180b prova os objetos novos
// AUSENTES e a base que o pre-voo da migration exige (6 itens; o fin_dre nao entra: a funcao nao o le e a migration nao o confere). Nenhuma das duas exige dono cadastrado: isso e' a 88c, e nao bloqueia.
const ROL_DA_180A = [
  "controle: catalogo publico visivel",
  "fiscal_cadastro_salvar: uma so, com o corpo da 20261440000000 (md5)",
  "fiscal_cadastro_salvar: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path fixo em public, jsonb, um argumento p jsonb)",
  "fiscal_cadastro_salvar: EXECUTE so para authenticated (PUBLIC, anon e service_role nao)",
  "fiscal_cadastro e fiscal_cadastro_log: tabelas comuns com RLS ligada sem FORCE, uma politica de SELECT (authenticated) cada, so do admin atual",
  "fiscal_cadastro e fiscal_cadastro_log: so SELECT para authenticated e service_role; nenhuma escrita para ninguem de aplicacao; anon e PUBLIC nada",
  "fiscal_cadastro e fiscal_cadastro_log: colunas com o tipo e a nulidade da migration (atualizado_em e atualizado_por NOT NULL, id boolean e id bigint identity)",
  "fiscal_cadastro: no maximo uma linha por banco (chave primaria em id, CHECK id) e os CHECKs de regime, atividade e dia 1 existem",
  "fiscal_cadastro_log: a sequencia do identity existe e nao tem grant para ninguem alem do dono",
];
const ROL_DA_180B = [
  "controle: catalogo publico visivel",
  "fiscal_cadastro_salvar: ainda NAO existe",
  "fiscal_cadastro e fiscal_cadastro_log: ainda NAO existem",
  "as portas do admin atual existem com o corpo da 20261197000000 (md5), rls_admin_atual() executavel pelo authenticated e nao pelo anon",
  "dono_da_loja existe com a forma da 20261383000000 (loja boolean, user_id uuid, desde timestamptz, tudo NOT NULL) e RLS ligada",
  "a politica fin_lancamentos_admin_select_policy existe como a 20261202000000 a deixa (SELECT, so authenticated, rls_admin_atual())",
];
// Lote 181 (20261450000000, a loja guarda os fornecedores e so o admin da loja enxerga: tabela fornecedores e a funcao do gatilho que carimba
// as datas). A 181a prova o estado novo (9 itens, so catalogo, sem ler linha de tabela alguma). A 181b prova os objetos novos AUSENTES e a base que o
// pre-voo da migration exige (5 itens). Nenhuma das duas le contato de fornecedor: e' dado comercial da loja.
const ROL_DA_181A = [
  "controle: catalogo publico visivel",
  "fornecedores_carimba_atualizado_em: uma so, com o corpo da 20261450000000 (md5)",
  "fornecedores_carimba_atualizado_em: atributos de sempre (plpgsql, trigger, NAO SECURITY DEFINER, search_path fixo em public) e EXECUTE para ninguem de aplicacao",
  "fornecedores: tabela comum com RLS ligada sem FORCE e fora da publicacao do realtime",
  "fornecedores: colunas com o tipo e a nulidade da migration (id uuid, nome NOT NULL, favorito boolean NOT NULL, criado_em e atualizado_em NOT NULL)",
  "fornecedores: chave primaria em id e os sete CHECKs (nome, whatsapp, instagram, site, cidade, uf, observacoes), sem chave estrangeira",
  "fornecedores: exatamente QUATRO politicas (select, insert, update, delete), so para authenticated, so do admin atual (rls_admin_atual())",
  "fornecedores: SELECT, INSERT, UPDATE e DELETE so para authenticated; anon, PUBLIC e service_role nada; nenhum privilegio por coluna",
  "fornecedores: um unico gatilho, BEFORE INSERT OR UPDATE por linha, habilitado, apontando para fornecedores_carimba_atualizado_em",
];
const ROL_DA_181B = [
  "controle: catalogo publico visivel",
  "fornecedores_carimba_atualizado_em: ainda NAO existe",
  "fornecedores: a tabela ainda NAO existe",
  "a porta rls_admin_atual() existe com o corpo da 20261197000000 (md5), executavel pelo authenticated e nao pelo anon",
  "gen_random_uuid() existe (default do id; PostgreSQL 13 ou mais novo)",
];
// Lote 182 (20261460000000, a loja tem estado de vida: as colunas estado, estado_desde e estado_sha em frota_lojas, a resolver_loja com o filtro
// do estado e a resolver_loja_com_estado nova). A 182a prova o estado novo (8 itens, so catalogo, nenhuma linha da caderneta e lida). A 182b prova os
// objetos novos AUSENTES e a base que o pre-voo da migration exige (6 itens: a resolver_loja da 20261141 intacta, a forma da caderneta e o pgcrypto).
const ROL_DA_182A = [
  "controle: catalogo publico visivel",
  "resolver_loja: uma so, com o corpo da 20261460000000 (md5)",
  "resolver_loja: atributos de sempre (plpgsql, SECURITY DEFINER, VOLATILE, search_path vazio, as 6 colunas) e EXECUTE so do anon",
  "resolver_loja_com_estado: uma so, com o corpo da 20261460000000 (md5)",
  "resolver_loja_com_estado: as travas da v1 (plpgsql, SECURITY DEFINER, VOLATILE, search_path vazio, o mesmo dono, 7 colunas terminando em estado) e EXECUTE so do anon",
  "frota_lojas: as colunas estado (text NOT NULL, padrao ativa), estado_desde (timestamptz NOT NULL, padrao now()) e estado_sha (text) com a forma da migration",
  "frota_lojas: o CHECK frota_lojas_estado_check, validado, aceita so ativa, adormecida e encerrada",
  "frota_lojas e frota_segredo continuam fechadas (RLS ligada, nenhuma politica, nada para anon, authenticated e PUBLIC)",
];
const ROL_DA_182B = [
  "controle: catalogo publico visivel",
  "resolver_loja_com_estado: ainda NAO existe",
  "frota_lojas: as colunas estado, estado_desde e estado_sha e o CHECK frota_lojas_estado_check ainda NAO existem",
  "resolver_loja: uma so, com o corpo da 20261141000000 (md5), os atributos de sempre e EXECUTE so do anon",
  "frota_lojas e frota_segredo existem com a forma da 20261141000000 (as 6 colunas de texto e ativa boolean NOT NULL) e o mesmo dono da resolver_loja",
  "extensions.crypt(text, text) existe (pgcrypto, a porta da chave da frota)",
];
// Lote 183 (20261470000000, a loja muda de estado so pela porta: a tabela frota_estado_historico, a porta frota_mudar_estado so do dono e o
// gatilho frota_lojas_estado_so_pela_porta em frota_lojas). A 183a prova o estado novo (9 itens, so catalogo, nenhuma linha da caderneta nem do
// historico e lida). A 183b prova os objetos novos AUSENTES e a base que o pre-voo da migration exige (5 itens: a 20261460000000 aplicada).
const ROL_DA_183A = [
  "controle: catalogo publico visivel",
  "frota_mudar_estado: uma so, com o corpo da 20261470000000 (md5)",
  "frota_mudar_estado: atributos (plpgsql, SECURITY INVOKER, VOLATILE, search_path vazio, os 9 argumentos e as 6 colunas, o dono de frota_lojas) e EXECUTE so do dono",
  "frota_lojas_estado_so_pela_porta: uma so, com o corpo da 20261470000000 (md5), funcao de gatilho sem SECURITY DEFINER, search_path vazio e EXECUTE so do dono",
  "frota_lojas: um so gatilho frota_lojas_estado_so_pela_porta, BEFORE INSERT OR UPDATE OF estado, estado_desde, estado_sha e project_ref, por linha, habilitado, apontando para a funcao dele",
  "frota_estado_historico: colunas com o tipo, a nulidade e o padrao da migration (id bigint identity, quem padrao session_user, em padrao now())",
  "frota_estado_historico: chave primaria em id e os CHECKs de estados, sha e motivo, todos validados",
  "frota_estado_historico: tabela comum com RLS ligada, nenhuma politica, o dono de frota_lojas e nada para PUBLIC, anon, authenticated e service_role (tabela, colunas e sequencia)",
  "a base da 20261460000000 continua: frota_lojas com as colunas estado, estado_desde e estado_sha e o CHECK dos tres estados",
];
const ROL_DA_183B = [
  "controle: catalogo publico visivel",
  "frota_mudar_estado: ainda NAO existe",
  "frota_lojas_estado_so_pela_porta: ainda NAO existe (nem a funcao nem o gatilho em frota_lojas)",
  "frota_estado_historico: a tabela ainda NAO existe",
  "a 20261460000000 esta aplicada: as colunas estado, estado_desde e estado_sha e o CHECK dos tres estados em frota_lojas, e a resolver_loja e a resolver_loja_com_estado com os corpos dela (md5)",
];
// Lote 184 (20261480000000, a caderneta fecha para o service_role: REVOKE ALL em frota_lojas e frota_segredo FROM service_role). A 184a prova
// o estado novo (6 itens, so catalogo, nenhuma linha da caderneta e lida: o service_role sem nada nas duas, as duas fechadas para PUBLIC/anon/
// authenticated e as portas do porteiro intactas). A 184b prova o estado de antes que o rollback reproduz (o service_role com TUDO nas duas) e a
// base que o pre-voo exige (5 itens: o mesmo dono e a 20261460000000 aplicada).
const ROL_DA_184A = [
  "controle: catalogo publico visivel",
  "frota_lojas: service_role sem nenhum privilegio (nenhuma entrada na ACL da tabela nem das colunas; SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES e TRIGGER negados)",
  "frota_segredo: service_role sem nenhum privilegio (nenhuma entrada na ACL da tabela nem das colunas; SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES e TRIGGER negados)",
  "frota_lojas e frota_segredo continuam fechadas para PUBLIC, anon e authenticated (tabela comum, RLS ligada, nenhuma politica, nenhum privilegio de tabela nem de coluna)",
  "resolver_loja e resolver_loja_com_estado: uma so cada, com os corpos da 20261460000000 (md5)",
  "resolver_loja e resolver_loja_com_estado: SECURITY DEFINER, o mesmo dono de frota_lojas e frota_segredo e EXECUTE so do anon (PUBLIC, authenticated e service_role nao)",
];
const ROL_DA_184B = [
  "controle: catalogo publico visivel",
  "frota_lojas: service_role ainda com TODOS os privilegios de tabela (o conjunto do dono, concedido pelo dono, sem grant option) e nenhum de coluna",
  "frota_segredo: service_role ainda com TODOS os privilegios de tabela (o conjunto do dono, concedido pelo dono, sem grant option) e nenhum de coluna",
  "frota_lojas e frota_segredo existem com o mesmo dono da resolver_loja e da resolver_loja_com_estado",
  "a 20261460000000 esta aplicada: resolver_loja e resolver_loja_com_estado com os corpos dela (md5)",
];
// Lote 188 (20261510000000, o livro de registro guarda a versao antiga: as tabelas livro_de_registro, _chave e _falhas, as funcoes
// livro_de_registro_anotar e livro_de_registro_limpar, os 34 gatilhos por comando nas 17 tabelas de dinheiro e o job diario da limpeza).
// A 188a prova o estado novo (10 itens, so catalogo e o agendador sem o comando; nenhuma linha do livro nem das 17 e lida; NAO exige a chave
// ligada). A 188b prova os objetos novos AUSENTES e a base que o pre-voo da migration exige (7 itens). A 188m (medicao do volume) e' rol aberto.
const ROL_DA_188A = [
  "controle: catalogo publico visivel",
  "livro_de_registro_anotar: uma so, com o corpo da 20261510000000 (md5)",
  "livro_de_registro_anotar: plpgsql, trigger, SECURITY DEFINER, search_path pg_catalog e pg_temp, lock_timeout 200ms, e EXECUTE para ninguem de aplicacao",
  "livro_de_registro_limpar: uma so, com o corpo da 20261510000000 (md5)",
  "livro_de_registro_limpar: plpgsql, jsonb, SECURITY DEFINER, search_path pg_catalog e pg_temp, statement_timeout 60s, e EXECUTE para ninguem de aplicacao",
  "livro_de_registro, livro_de_registro_chave e livro_de_registro_falhas: tabelas comuns, RLS ligada, nenhuma politica, fora do realtime, nada para PUBLIC, anon, authenticated e service_role (tabela e colunas)",
  "livro_de_registro_id_seq: a sequencia do id existe e nada para PUBLIC, anon, authenticated e service_role",
  "as 3 tabelas do livro: colunas com o tipo e a nulidade da migration (livro, chave e falhas)",
  "as 17 tabelas: os 34 gatilhos do livro (alteracao e exclusao) por comando, habilitados, com as transicoes e o argumento do titular, e nenhum outro gatilho usando livro_de_registro_anotar",
  "o job limpar-livro-de-registro: agendado as 06:17 UTC todo dia e ativo",
];
const ROL_DA_188B = [
  "controle: catalogo publico visivel",
  "livro_de_registro_anotar e livro_de_registro_limpar: ainda NAO existem",
  "livro_de_registro, livro_de_registro_chave e livro_de_registro_falhas: as tabelas ainda NAO existem",
  "nenhum gatilho tr_livro_alteracao ou tr_livro_exclusao em tabela nenhuma, e o job limpar-livro-de-registro NAO agendado",
  "as 17 tabelas existem, comuns, cada uma com chave primaria de UMA coluna chamada id",
  "as colunas do titular existem como uuid (marketplace_orders.user_id, devolucoes.user_id e order_id ou devolucao_id nas 4 filhas)",
  "Postgres 14 ou mais novo, cron.schedule(text, text, text), cron.job e auth.uid() existem",
];
// 185 (privilegios padrao de public, SO LEITURA, sem migration: o que objeto NOVO de public criado pelo postgres recebe pelo ALTER DEFAULT
// PRIVILEGES — a regra que projeto Supabase novo nao tem desde 30/05/2026 e que o instalador da loja nova reaplica). 8 linhas; a 8a e so
// registro (quem recebe EXECUTE em funcao nova). AINDA FORA de ROL_FECHADO_POR_CONSULTA: entrar la exige a MESMA linha em
// CONSULTAS_DE_ROL_FECHADO de scripts/frota/publicar-release.mjs (tests/ci_conferir_banco_test.ts e frota_publicar_release_test.ts
// conferem que as duas listas sao iguais). Ate la o workflow roda a 185 e o veredito sai sem ` rol=`.
const ROL_DA_185 = [
  "controle: catalogo publico visivel",
  "tabelas novas de public criadas pelo postgres: anon recebe SELECT, INSERT, UPDATE e DELETE",
  "tabelas novas de public criadas pelo postgres: authenticated recebe SELECT, INSERT, UPDATE e DELETE",
  "tabelas novas de public criadas pelo postgres: service_role recebe SELECT, INSERT, UPDATE e DELETE",
  "sequencias novas de public criadas pelo postgres: anon recebe USAGE e SELECT",
  "sequencias novas de public criadas pelo postgres: authenticated recebe USAGE e SELECT",
  "sequencias novas de public criadas pelo postgres: service_role recebe USAGE e SELECT",
  "funcoes novas de public criadas pelo postgres: quem recebe EXECUTE (so registro, esperado = o que o provisionador do CI define)",
];
// Lote 186 (20261490000000, a caderneta confere a chave sem bcrypt por chamada: frota_segredo ganha hash_rapido/hash_rapido_de e as duas
// portas trocam so a conferencia da chave). A 186a prova o estado novo (6 itens, so catalogo, nenhuma linha da caderneta e lida: as duas colunas,
// as duas portas com os corpos novos e as travas de sempre, a caderneta fechada para todo papel que nao e o dono, o pgcrypto). A 186b prova o
// estado de antes (as colunas ausentes) e a base que o pre-voo exige (5 itens: os corpos da 20261460000000, a 20261470/20261480 aplicadas, o pgcrypto).
const ROL_DA_186A = [
  "controle: catalogo publico visivel",
  "frota_segredo: as colunas hash_rapido e hash_rapido_de (text, aceitam nulo, sem padrao, sem privilegio de coluna) existem",
  "resolver_loja: uma so, com o corpo da 20261490000000 (md5), os atributos de sempre (plpgsql, SECURITY DEFINER, VOLATILE, search_path vazio, as 6 colunas) e EXECUTE so do anon",
  "resolver_loja_com_estado: uma so, com o corpo da 20261490000000 (md5), as travas da v1 (7 colunas terminando em estado, o mesmo dono) e EXECUTE so do anon",
  "frota_lojas e frota_segredo continuam fechadas (tabela comum, RLS ligada, nenhuma politica, nada para PUBLIC, anon, authenticated e service_role) e com o dono das duas portas",
  "extensions.crypt(text, text) e extensions.digest(text, text) existem (pgcrypto, a porta da chave da frota e o atalho)",
];
const ROL_DA_186B = [
  "controle: catalogo publico visivel",
  "frota_segredo: as colunas hash_rapido e hash_rapido_de ainda NAO existem",
  "a 20261460000000 esta aplicada: resolver_loja e resolver_loja_com_estado, uma so cada, com os corpos dela (md5), SECURITY DEFINER e o mesmo dono de frota_lojas e frota_segredo",
  "a 20261470000000 e a 20261480000000 estao aplicadas: a porta frota_mudar_estado existe e o service_role nao alcanca frota_lojas nem frota_segredo",
  "extensions.crypt(text, text) e extensions.digest(text, text) existem (pgcrypto no schema extensions)",
];
// Lote 190 (20261530000000, a loja grande nao trava o balcao nem os avisos: a porta leve buscar_clientes_do_balcao, sem ler pedidos, e os
// indices de produtos (data_cadastro DESC, id) e do historico do pedido (new_status, created_at DESC)). A 190a prova o estado novo (6 itens,
// so catalogo: a porta com o corpo desta migration e o EXECUTE so do authenticated, os 2 indices validos com a definicao exata e a
// get_admin_customers_paged intacta). A 190b prova o estado de antes (5 itens: porta e indices ausentes, a base que o pre-voo exige e a
// porta antiga com o corpo da 20261412000000, de onde o filtro foi copiado).
const ROL_DA_190A = [
  "controle: catalogo publico visivel",
  "buscar_clientes_do_balcao: uma so, com o corpo da 20261530000000 (md5), plpgsql, SECURITY DEFINER, STABLE, search_path public, extensions, (p_search text, p_limite integer) devolvendo jsonb",
  "buscar_clientes_do_balcao: EXECUTE so do authenticated (nada para PUBLIC, anon e service_role)",
  "idx_produtos_data_cadastro_id: indice valido em produtos (data_cadastro DESC, id)",
  "idx_order_history_status_criado: indice valido em marketplace_order_history (new_status, created_at DESC)",
  "get_admin_customers_paged: intacta (uma so, corpo da 20261412000000 (md5), SECURITY DEFINER, EXECUTE do authenticated e do service_role, nada para PUBLIC e anon)",
];
const ROL_DA_190B = [
  "controle: catalogo publico visivel",
  "buscar_clientes_do_balcao ainda NAO existe (nenhuma sobrecarga)",
  "idx_produtos_data_cadastro_id e idx_order_history_status_criado ainda NAO existem (nenhuma relacao com esses nomes em public)",
  "a base que o pre-voo exige: produtos, marketplace_order_history, profiles, user_addresses e auth.users com as colunas lidas, is_admin(), is_admin_atual() e extensions.unaccent(text)",
  "get_admin_customers_paged: uma so, com o corpo da 20261412000000 (md5), de onde o filtro da porta nova foi copiado",
];
// Lote 187 (20261500000000, a loja registra a saude da reconciliacao: a tabela fechada saude_da_reconciliacao, a porta da edge
// saude_da_reconciliacao_registrar so do service_role e a leitura publica saude_da_loja de anon e authenticated). A 187a prova o estado novo
// (8 itens, so catalogo: nenhuma linha lida, nenhuma funcao chamada). A 187b prova os tres objetos ausentes e os papeis que o pre-voo exige (5 itens).
const ROL_DA_187A = [
  "controle: catalogo publico visivel",
  "saude_da_reconciliacao: tabela comum com as 6 colunas, a chave (id) e os 4 CHECKs desta migration, sem default",
  "saude_da_reconciliacao: RLS ligada sem FORCE e sem politica; nenhum privilegio de tabela nem de coluna para PUBLIC, anon, authenticated e service_role",
  "saude_da_reconciliacao_registrar: uma so, com o corpo desta migration (md5), plpgsql, SECURITY DEFINER, VOLATILE, search_path fixo, (boolean, text[]) devolve void",
  "saude_da_reconciliacao_registrar: EXECUTE so do service_role (PUBLIC, anon e authenticated nao)",
  "saude_da_loja: uma so, com o corpo desta migration (md5), plpgsql, SECURITY DEFINER, STABLE, search_path fixo, sem argumento, devolve jsonb",
  "saude_da_loja: EXECUTE de anon e authenticated (PUBLIC e service_role nao)",
  "as duas funcoes tem o mesmo dono da tabela",
];
const ROL_DA_187B = [
  "controle: catalogo publico visivel",
  "saude_da_reconciliacao: a tabela ainda NAO existe",
  "saude_da_reconciliacao_registrar: ainda NAO existe (nenhuma funcao com esse nome em public)",
  "saude_da_loja: ainda NAO existe (nenhuma funcao com esse nome em public)",
  "os papeis anon, authenticated e service_role existem (a base que o pre-voo exige)",
];
// Lote 191 (20261540000000, a loja nova nasce com a ficha: INSERT da linha id = 1 de store_config com ON CONFLICT DO NOTHING e a MARCA no
// catalogo, o comentario 'ficha_da_loja_20261540000000' da tabela). A 191a prova a marca E a ficha (4 itens): na IKCOUS e na Savy a linha ja
// existia, entao so a marca distingue o antes do depois. A 191b prova a base do pre-voo (chave em id, NOT NULL com default, comentario NULL) e
// traz uma linha INFORMATIVA (a ficha ja existe? esperado = vivo, nunca reprova; molde da 111a) (5 itens).
const ROL_DA_191A = [
  "controle: catalogo publico visivel",
  "store_config: o comentario da tabela e a marca desta migration (ficha_da_loja_20261540000000)",
  "store_config: a ficha (linha id = 1) existe",
  "v_store_config: a leitura publica devolve exatamente 1 linha (a que o porteiro e a identidade leem)",
];
const ROL_DA_191B = [
  "controle: catalogo publico visivel",
  "store_config: a tabela existe com chave primaria ou unica exatamente em (id) (o alvo do ON CONFLICT)",
  "store_config: toda coluna NOT NULL alem de id tem default (o INSERT so com id nao falha)",
  "store_config: o comentario da tabela ainda e NULL (a marca desta migration ainda NAO existe, nem outro comentario)",
  "informativo: a ficha (linha id = 1 de store_config) ja existe antes do apply",
];
// Lote 192 (20261550000000, o admin copia e apaga as fotos da loja: as politicas SELECT "Admin Select Access (products|banners)" em
// storage.objects, so authenticated e so o admin de agora, rls_admin_atual). A 192a prova as duas politicas exatas e a RLS ligada (4 itens); a
// 192b prova que as duas ainda NAO existem e a base do pre-voo (rls_admin_atual da 20261197 com EXECUTE so de authenticated; RLS ligada) (5).
const ROL_DA_192A = [
  "controle: politicas de storage.objects visiveis a este papel",
  "Admin Select Access (products): SELECT PERMISSIVE so para authenticated, so no bucket products e so para o admin de agora (rls_admin_atual)",
  "Admin Select Access (banners): SELECT PERMISSIVE so para authenticated, so no bucket banners e so para o admin de agora (rls_admin_atual)",
  "storage.objects: RLS ligada (sem ela as politicas nao valem)",
];
const ROL_DA_192B = [
  "controle: politicas de storage.objects visiveis a este papel",
  "Admin Select Access (products): ainda NAO existe em storage.objects",
  "Admin Select Access (banners): ainda NAO existe em storage.objects",
  "rls_admin_atual(): corpo da 20261197000000, SECURITY DEFINER, EXECUTE de authenticated e nao de anon (a base do pre-voo)",
  "storage.objects: existe com RLS ligada (a base do pre-voo)",
];
// Lote 193 (20261560000000, o infinito nao entra no banco: CHECKs que recusam Infinity e -Infinity na taxa de entrega local, no preco
// proprio da variacao e no valor do cupom, separados das restricoes da 20261400000000). A 193a prova as tres restricoes com a regra
// exata (4 itens); a 193b prova que as tres ainda NAO existem e a base do pre-voo (as colunas numeric e preco_venda COM precisao) (5).
// A 193m (medicao, so contagens, rol fechado com ok = contagem 0; NAO e' prova do portao) conta os infinitos JA GUARDADOS em cada
// coluna, para rodar em cada loja ANTES do apply: contagem > 0 faz a guarda da migration recusar a loja (4 itens).
const ROL_DA_193A = [
  "controle: catalogo publico visivel",
  "store_config: CHECK store_config_local_delivery_fee_finito (sem Infinity nem -Infinity na taxa de entrega local) existe",
  "product_variants: CHECK product_variants_price_override_finito (sem Infinity nem -Infinity no preco proprio da variacao; NULL segue valendo) existe",
  "coupons: CHECK coupons_value_finito (sem Infinity nem -Infinity no valor do cupom) existe",
];
const ROL_DA_193B = [
  "controle: catalogo publico visivel",
  "store_config.local_delivery_fee: e numeric e o CHECK store_config_local_delivery_fee_finito ainda NAO existe",
  "product_variants.price_override: e numeric e o CHECK product_variants_price_override_finito ainda NAO existe",
  "coupons.value: e numeric e o CHECK coupons_value_finito ainda NAO existe",
  "produtos.preco_venda: e numeric COM precisao (o tipo ja recusa infinito; a base do pre-voo)",
];
const ROL_DA_193M = [
  "controle: a RLS nao vale para quem leu em store_config, product_variants e coupons (a contagem e da loja inteira)",
  "store_config.local_delivery_fee: linhas com Infinity ou -Infinity ja guardado",
  "product_variants.price_override: linhas com Infinity ou -Infinity ja guardado (NULL nao conta)",
  "coupons.value: linhas com Infinity ou -Infinity ja guardado",
];
// Lote 194 (20261570000000, o endereco antigo encaminha para o novo: a tabela frota_enderecos_que_encaminham, o gatilho que recusa o
// endereco principal, a porta de leitura resolver_encaminhamento so do anon e a de troca frota_trocar_dominio so do dono). A 194a prova a
// tabela com a forma exata e fechada, o gatilho e as duas portas pelo md5 (6 itens); a 194b prova que nada disso existe e a base do pre-voo
// (a 20261490 aplicada; a chave e o CHECK de formato de frota_lojas) (5). As duas leem so o catalogo.
const ROL_DA_194A = [
  "controle: catalogo publico visivel",
  "frota_enderecos_que_encaminham: as 5 colunas (host, loja_id, motivo, criado_em, quem), a chave em host, os CHECKs de formato do host e do motivo e a chave estrangeira para frota_lojas(id) ON DELETE CASCADE",
  "frota_enderecos_que_encaminham: fechada (tabela comum, RLS ligada, nenhuma politica, nada para PUBLIC, anon, authenticated e service_role, nem em coluna) e com o dono de frota_lojas",
  "frota_enderecos_que_encaminham_nao_e_principal: o gatilho BEFORE INSERT OR UPDATE OF host por linha, habilitado, na funcao com o corpo da 20261570000000 (md5) e EXECUTE so do dono",
  "resolver_encaminhamento: uma so, com o corpo da 20261570000000 (md5), plpgsql, SECURITY DEFINER, VOLATILE, search_path vazio, TABLE(destino text), EXECUTE so do anon e o dono de frota_lojas",
  "frota_trocar_dominio: uma so, com o corpo da 20261570000000 (md5), plpgsql, SECURITY INVOKER, search_path vazio, as 4 colunas de retorno e EXECUTE so do dono",
];
const ROL_DA_194B = [
  "controle: catalogo publico visivel",
  "frota_enderecos_que_encaminham e a funcao do gatilho dela ainda NAO existem",
  "resolver_encaminhamento e frota_trocar_dominio ainda NAO existem",
  "a 20261490000000 esta aplicada: frota_segredo com hash_rapido e hash_rapido_de, resolver_loja e resolver_loja_com_estado uma so cada com os corpos dela (md5)",
  "frota_lojas: a chave em id (text) e o CHECK de formato do dominio_publico da 20261141000000 (a base do pre-voo)",
];
// Lote 195 (20261590000000, a loja guarda o dia da pausa do teste: a coluna assinatura_da_loja.pausa_em e a porta assinatura_da_loja_gravar com a 11a
// chave opcional; aditiva, exige a 20261399998000). Somente catalogo: nenhuma linha do cartao nem da chave e' lida e nenhuma funcao e' chamada. A 195a
// prova a coluna (date, anulavel, sem padrao), o corpo novo da porta (md5), os atributos e o EXECUTE, e definir_chave e o leitor intactos (6); antes do
// apply responde "nao", nunca erro. A 195b prova a ausencia da coluna e as premissas do pre-voo (a porta da 20261399998000, definir_chave) (4).
const ROL_DA_195A = [
  "controle: catalogo publico visivel",
  "assinatura_da_loja.pausa_em: date, anulavel e sem padrao",
  "assinatura_da_loja_gravar: uma so, com o corpo da 20261590000000 (md5)",
  "assinatura_da_loja_gravar: atributos de sempre (SECURITY DEFINER, plpgsql, VOLATILE, search_path public e pg_temp, retorna jsonb) e EXECUTE so para anon e authenticated (service_role e PUBLIC nada)",
  "assinatura_da_loja_definir_chave: intacta, com o corpo da 20261399998000 (md5)",
  "assinatura_da_loja_ler: intacto, com o corpo da 20261381000000 (md5)",
];
const ROL_DA_195B = [
  "controle: catalogo publico visivel",
  "assinatura_da_loja.pausa_em: ainda NAO existe (o cartao tem as 13 colunas da 20261177000000)",
  "assinatura_da_loja_gravar: uma so, com o corpo da 20261399998000 (md5; a premissa do pre-voo)",
  "assinatura_da_loja_definir_chave: intacta, com o corpo da 20261399998000 (md5)",
];
// Lote 196 (20261600000000, a loja pausa o pedido novo: a tabela pausa_de_vendas, 5 funcoes e 2 gatilhos; aditiva, exige a 20261197000000, a
// 20261399998000 e a 20261590000000, e NAO redefine v23 nem v24). Somente catalogo: a 196a nao le nenhuma linha e nao chama funcao; prova a tabela fechada,
// as 5 funcoes (md5, atributos, EXECUTE por papel) e os 2 gatilhos ligados (10); antes do apply responde "nao", nunca erro. A 196b prova a ausencia de
// tudo, as premissas do pre-voo e UMA contagem de dado: nenhuma loja em manutencao hoje (8).
const ROL_DA_196A = [
  "controle: catalogo publico visivel",
  "pausa_de_vendas: tabela de linha unica com as 4 colunas, RLS ligada e nenhuma politica",
  "pausa_de_vendas: nenhum privilegio (tabela ou coluna) para anon, authenticated nem service_role",
  "data_da_pausa_de_vendas: uma so, corpo da 20261600000000 (md5), SQL IMMUTABLE com search_path fixo, EXECUTE de ninguem",
  "marcar_suspensa_desde: uma so, corpo da 20261600000000 ou da sucessora 20261630000000 (md5), SECURITY DEFINER com search_path fixo, EXECUTE de ninguem",
  "motivo_da_loja_nao_aceitar_pedido: uma so, corpo da 20261600000000 ou da sucessora 20261661000000 (md5), STABLE SECURITY DEFINER com search_path fixo, EXECUTE de ninguem",
  "a_loja_aceita_pedido_novo: uma so, corpo da 20261600000000 (md5), SECURITY DEFINER com search_path fixo, EXECUTE de ninguem",
  "situacao_das_vendas_da_loja: uma so, corpo da 20261600000000 (md5), STABLE SECURITY DEFINER com search_path fixo, EXECUTE so de authenticated",
  "tr_a_loja_aceita_pedido_novo: BEFORE INSERT por linha em marketplace_orders, com o WHEN do balcao, ligado",
  "tr_assinatura_marca_suspensa_desde: AFTER INSERT OR UPDATE OF status por linha em assinatura_da_loja, ligado",
];
const ROL_DA_196B = [
  "controle: catalogo publico visivel",
  "pausa_de_vendas: ainda NAO existe",
  "as 5 funcoes da 20261600000000: nenhuma existe ainda (com qualquer assinatura)",
  "os 2 gatilhos da 20261600000000: nenhum existe ainda",
  "premissa: marketplace_orders.canal (text NOT NULL) e idempotency_key (uuid); store_config.manutencao (boolean NOT NULL)",
  "premissa: is_admin() e is_admin_atual() existem (20261197000000)",
  "premissa: o cartao com as 14 colunas da 20261590000000 (com pausa_em) e a tabela da chave da 20261399998000",
  "store_config: nenhuma linha com manutencao = true hoje (se houver, a loja passa a recusar pedido online no apply: avisar o dono antes)",
];
// Lote 197 (20261610000000, o catalogo e a configuracao chegam ao vivo em toda loja: 10 tabelas entram na publicacao supabase_realtime; aditiva,
// exige a 20261061000000). Somente catalogo, nenhuma linha de tabela lida. A 197a prova as 10 e as 3 da 20261061 na publicacao, nenhuma outra alem
// de coupons (TOLERADA: a IKCOUS a tem, posta a mao) e a RLS ligada (6); positiva com 13 (Savy, loja nova) e com 14 (IKCOUS, ja antes do apply).
// A 197b prova que pelo menos uma das 10 esta fora e as premissas do pre-voo (6).
const ROL_DA_197A = [
  "controle: catalogo publico visivel",
  "a publicacao supabase_realtime existe, nao e FOR ALL TABLES e publica INSERT, UPDATE e DELETE",
  "as 10 tabelas do catalogo e da configuracao estao na publicacao",
  "as 3 tabelas da 20261061000000 (pedido, item do pedido, notificacao) continuam na publicacao",
  "nenhuma outra tabela do esquema public esta na publicacao (so as 13 e coupons, tolerada)",
  "as 10 tabelas existem com RLS ligada (e coupons, se publicada)",
];
const ROL_DA_197B = [
  "controle: catalogo publico visivel",
  "pelo menos uma das 10 tabelas ainda esta fora da publicacao",
  "premissa: a publicacao supabase_realtime existe e nao e FOR ALL TABLES",
  "premissa: as 10 tabelas existem com RLS ligada e identidade de replicacao utilizavel (chave primaria, FULL ou indice)",
  "premissa: as 3 tabelas da 20261061000000 ja estao na publicacao",
  "nenhuma tabela do esquema public alem das 13 e de coupons (tolerada) esta na publicacao",
];
// O rol das consultas do lote da 20261620000000 (a soma das categorias fecha com o faturamento no centavo): as MESMAS 2 linhas da 164 (so
// get_category_analytics muda de corpo). Somente catalogo: nenhuma linha de pedido e lida e a funcao nao e chamada. A 198a espera o corpo
// desta (md5); a 198b, o da 20261409000000 ou o desta (reaplicacao idempotente).
const ROL_DA_198 = [
  "get_category_analytics: corpo exato (md5)",
  "get_category_analytics: assinatura e atributos conhecidos",
];
// O rol das consultas do lote da 20261630000000 (a loja ja suspensa tambem pausa): as MESMAS 4 linhas na 199a e na 199b (so a marca
// marcar_suspensa_desde muda de corpo). Somente catalogo: nenhuma linha do cartao nem da pausa e lida e a marca nao e chamada. A 199a espera o
// corpo desta (md5); a 199b, o da 20261600000000 ou o desta (reaplicacao idempotente).
const ROL_DA_199 = [
  "marcar_suspensa_desde: corpo exato (md5)",
  "marcar_suspensa_desde: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path fixo e EXECUTE de ninguem",
  "tr_assinatura_marca_suspensa_desde: AFTER INSERT OR UPDATE OF status por linha em assinatura_da_loja, chama a marca, ligado",
  "pausa_de_vendas: a tabela de linha unica da 20261600000000 (4 colunas)",
];
// Lote 200 (20261640000000, a devolucao com a mesma chave nao paga duas vezes: a coluna order_refunds.chave_da_solicitacao, o indice unico parcial
// uq_order_refunds_chave_da_solicitacao e a funcao NOVA solicitar_estorno_com_chave; aditiva, exige a 20261241000000). Somente catalogo: nenhuma le
// devolucao ou pedido e nenhuma chama a funcao. A 200a prova o corpo exato (md5), os atributos e o EXECUTE so do authenticated, a coluna (uuid, anulavel,
// sem padrao) e o indice valido (5); antes do apply responde AUSENTE, nunca erro. A 200b prova a ausencia dos tres e as premissas do pre-voo (4).
const ROL_DA_200A = [
  "controle: funcoes de public visiveis a este papel",
  "solicitar_estorno_com_chave: corpo exato (md5)",
  "solicitar_estorno_com_chave: uma so, atributos conhecidos (SECURITY DEFINER, plpgsql, VOLATILE, retorno jsonb, 4 argumentos sem padrao, search_path=public) e EXECUTE so do authenticated (nem PUBLIC, anon ou service_role)",
  "order_refunds.chave_da_solicitacao: uuid, anulavel e sem padrao",
  "uq_order_refunds_chave_da_solicitacao: indice unico parcial (so chave preenchida) e valido",
];
const ROL_DA_200B = [
  "controle: catalogo publico visivel",
  "solicitar_estorno_com_chave, order_refunds.chave_da_solicitacao e uq_order_refunds_chave_da_solicitacao: ainda NAO existem",
  "pedido__saldo_a_estornar: corpo da 20261241000000 (md5), a conta que a funcao nova chama",
  "is_admin() e is_admin_atual() existem; order_refunds e marketplace_orders tem as colunas que a funcao nova le",
];
// Lote 201 (20261641000000, uma avaliacao por cliente e produto, e a media do painel so das publicadas: a funcao NOVA do gatilho
// avaliacao_uma_por_cliente_e_produto, o gatilho BEFORE INSERT tr_avaliacao_uma_por_cliente_e_produto em reviews e os corpos novos de
// get_admin_reviews_paged e get_reviews_metrics). Somente catalogo: nenhuma le avaliacao e nenhuma chama funcao. A 201a espera os corpos desta (md5);
// a 201b, os vigentes (20261399996000 e 20261381000000, sem funcao nem gatilho novos) ou os desta (reaplicacao idempotente). Rol de 6, o mesmo nas duas.
const ROL_DA_201 = [
  "avaliacao_uma_por_cliente_e_produto: corpo exato (md5)",
  "avaliacao_uma_por_cliente_e_produto: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path=public e EXECUTE de ninguem",
  "tr_avaliacao_uma_por_cliente_e_produto: BEFORE INSERT por linha em reviews, chama a funcao, ligado, sem WHEN",
  "get_admin_reviews_paged: corpo exato (md5), metricas globais so das publicadas",
  "get_reviews_metrics: corpo exato (md5), so as publicadas",
  "get_admin_reviews_paged e get_reviews_metrics: uma assinatura cada, SECURITY DEFINER plpgsql VOLATILE, EXECUTE de authenticated e service_role (nem anon nem PUBLIC)",
];
// Lote 202 (20261642000000, a peca que volta sem tamanho espera a lojista: devolver_estoque e admin_devolucao_concluir com o ramo da peca sem
// tamanho, a tabela NOVA pecas_sem_tamanho e as RPCs NOVAS pecas_sem_tamanho_pendentes e resolver_peca_sem_tamanho). Somente catalogo: nenhuma
// le pedido, devolucao, produto nem peca e nenhuma chama funcao. A 202a prova os quatro corpos (md5), o EXECUTE so do authenticated das RPCs novas e
// a tabela fechada (6); antes do apply responde AUSENTE/nao, nunca erro. A 202b prova a base vigente (389 e 395, ou os desta), a tabela ausente ou
// com a forma desta (o rollback a mantem) e as premissas do pre-voo (4).
const ROL_DA_202A = [
  "devolver_estoque: corpo exato (md5)",
  "admin_devolucao_concluir: corpo exato (md5)",
  "pecas_sem_tamanho_pendentes: corpo exato (md5)",
  "resolver_peca_sem_tamanho: corpo exato (md5)",
  "as duas RPCs novas: uma so cada, SECURITY DEFINER, search_path=public e EXECUTE so do authenticated (nem PUBLIC, anon ou service_role)",
  "pecas_sem_tamanho: a tabela da 20261642000000 (11 colunas), RLS ligada, sem politica e sem privilegio de aplicacao",
];
const ROL_DA_202B = [
  "devolver_estoque: corpo da 20261389100000 ou desta (md5)",
  "admin_devolucao_concluir: corpo da 20261395200000 ou desta (md5)",
  "pecas_sem_tamanho: ausente ou com a forma desta (11 colunas)",
  "is_admin() e is_admin_atual() existem; produtos, pedidos, variacoes e itens da devolucao tem as colunas que os corpos leem",
];
// Lote 203 (20261643000000, as listas dos ajustes nao somem entre aparelhos: SO o corpo de upsert_store_config e o de
// salvar_politica_de_devolucao, mesma assinatura, que conferem a lista vista e recusam com LST01). Somente catalogo: nenhuma le
// configuracao nem politica e nenhuma chama funcao. A 203a espera os dois corpos desta (md5) e os atributos/ACL de sempre (4); a 203b,
// a base vigente (310 e 99) ou os desta, as cinco colunas e as guardas de admin (4).
const ROL_DA_203A = [
  "controle: funcoes de public visiveis a este papel",
  "upsert_store_config: corpo exato (md5)",
  "salvar_politica_de_devolucao: corpo exato (md5)",
  "as duas RPCs: uma assinatura so cada, SECURITY DEFINER plpgsql VOLATILE com search_path=public, retorno jsonb, EXECUTE de authenticated e service_role (nem anon nem PUBLIC)",
];
const ROL_DA_203B = [
  "upsert_store_config: corpo da 20261310000000 ou desta (md5)",
  "salvar_politica_de_devolucao: corpo da 20261199000000 ou desta (md5)",
  "as cinco listas: formas_pagamento_entrega (text[]) e home_sections (jsonb) em store_config; metodos_locais, metodos_nacionais e categorias_sem_troca (text[]) em politica_devolucao",
  "is_admin() e is_admin_atual() existem",
];
// Lote 205 (20261645000000, o aviso do vale-troca diz que a loja combina: SO o corpo de devolucao_avisa_o_cliente muda, a frase do
// ramo vale). Somente catalogo: nenhuma le devolucao nem aviso. A 205a espera o corpo desta (md5); a 205b, o vigente (20261241000000)
// ou o desta (reaplicacao idempotente). Rol de 3, o mesmo nas duas.
const ROL_DA_205 = [
  "devolucao_avisa_o_cliente: corpo exato (md5), o aviso do vale diz que a loja combina",
  "devolucao_avisa_o_cliente: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated",
  "tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao",
];
// Lote 206 (20261650000000, a categoria so com produto excluido pode sair: SO o corpo de apagar_categoria_vazia muda, a recusa por
// produto). Somente catalogo: nenhuma le categoria nem produto. A 206a espera o corpo desta (md5); a 206b, o vigente (20261237000000)
// ou o desta (reaplicacao idempotente). Rol de 3, o mesmo nas duas.
const ROL_DA_206 = [
  "apagar_categoria_vazia: corpo exato (md5), a categoria so com produto excluido pode sair",
  "apagar_categoria_vazia: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno jsonb, search_path=public, EXECUTE so de authenticated e service_role",
  "categoria__usos: corpo da 20261237000000 (md5), conta os produtos com os excluidos a parte",
];
// Lote 207 (20261651000000, a ordem dos banners muda numa trava so: DUAS RPCs NOVAS, normalize_banners_atomic e move_banner_atomic,
// e nada mais muda). Somente catalogo: nenhuma le banner. A 207a espera as duas com o corpo desta (md5); a 207b, ausentes ou com o
// corpo desta (reaplicacao idempotente). As duas conferem a reorder_banners_atomic da 20261381000000 (o app em cache a chama) e a base
// que o pre-voo exige. Rol de 5, o mesmo nas duas.
const ROL_DA_207 = [
  "normalize_banners_atomic: corpo exato (md5), arruma a pagina inteira sob a trava da pagina",
  "move_banner_atomic: corpo exato (md5), acha o vizinho dentro do banco sob a mesma trava",
  "normalize_banners_atomic e move_banner_atomic: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE so de authenticated e service_role",
  "reorder_banners_atomic: corpo da 20261381000000 (md5), a troca antiga segue para o app em cache",
  "banners e is_admin_atual: as colunas id, position e order e a trava de admin de agora existem",
];
// Lote 208 (20261652000000, a loja nova confirma a entrega e o pagamento: duas colunas em store_config e o corpo de
// upsert_store_config). Somente catalogo: nenhuma le a ficha da loja. A 208a espera o corpo desta (md5) e as duas colunas; a
// 208b, o vigente (20261643000000) ou o desta, e as colunas ausentes (ou as duas na forma desta). Rol de 4 em cada.
const ROL_DA_208A = [
  "controle: funcoes de public visiveis a este papel",
  "upsert_store_config: corpo exato (md5), aceita as chaves de confirmacao",
  "upsert_store_config: uma assinatura so, SECURITY DEFINER plpgsql VOLATILE com search_path=public, retorno jsonb, EXECUTE de authenticated e service_role (nem anon nem PUBLIC)",
  "store_config: entrega_confirmada_em e pagamento_confirmado_em timestamptz, anulaveis, sem default",
];
const ROL_DA_208B = [
  "upsert_store_config: corpo da 20261643000000 ou desta (md5)",
  "upsert_store_config: uma assinatura so, SECURITY DEFINER plpgsql VOLATILE com search_path=public, retorno jsonb, EXECUTE de authenticated e service_role (nem anon nem PUBLIC)",
  "store_config: colunas de confirmacao ausentes as duas, ou as duas timestamptz anulaveis sem default (reaplicacao)",
  "is_admin() e is_admin_atual() existem",
];
// Lote 209 (20261653000000, a peca que volta para uma variacao desligada espera a lojista: os corpos de devolver_estoque e de
// admin_devolucao_concluir mudam, um bloco cada, e nasce a leitura pecas_sem_tamanho_da_devolucao da ficha). Somente catalogo: nenhuma
// le pedido, devolucao, produto nem peca e nenhuma chama funcao. A 209a espera os corpos e a leitura desta (md5); a 209b, os corpos da
// 20261642000000 ou os desta e a leitura AUSENTE ou a desta (reaplicacao idempotente). Rol de 5, o mesmo nas duas (atributos e ACL de
// sempre, o destino da peca que espera: a tabela e as RPCs da 20261642000000, e a leitura nova).
const ROL_DA_209 = [
  "devolver_estoque: corpo esperado (md5)",
  "admin_devolucao_concluir: corpo esperado (md5)",
  "devolver_estoque e admin_devolucao_concluir: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, devolver_estoque sem EXECUTE de aplicacao, admin_devolucao_concluir so de authenticated e service_role",
  "o destino da peca que espera: pecas_sem_tamanho e as RPCs da 20261642000000 no ar, com a forma e os corpos dela",
  "pecas_sem_tamanho_da_devolucao: corpo exato (md5), uma so, plpgsql SECURITY DEFINER STABLE, search_path=public, EXECUTE so de authenticated",
];
// Lote 210 (20261654000000, o caixa pertence ao dia em que abriu: fin_lancamento_salvar, fin_lancamento_baixar, fin_caixa_fechar_sessao e
// fin_caixa_movimentar_com_chave trocam so o corpo). A 210a e a 210b tem o MESMO rol de 13 linhas (controle e, para cada funcao, o md5,
// os atributos e a ACL); a 210a espera os corpos desta e a 210b os vigentes de antes (20261246000000, 20261199000000 e 20261252000000).
// So catalogo: nenhuma le lancamento, conta ou sessao de caixa.
const ROL_DA_210 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_lancamento_salvar: corpo exato (md5)",
  "fin_lancamento_salvar: assinatura e atributos conhecidos",
  "fin_lancamento_salvar: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_lancamento_baixar: corpo exato (md5)",
  "fin_lancamento_baixar: assinatura e atributos conhecidos",
  "fin_lancamento_baixar: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_caixa_fechar_sessao: corpo exato (md5)",
  "fin_caixa_fechar_sessao: assinatura e atributos conhecidos",
  "fin_caixa_fechar_sessao: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_caixa_movimentar_com_chave: corpo exato (md5)",
  "fin_caixa_movimentar_com_chave: assinatura e atributos conhecidos",
  "fin_caixa_movimentar_com_chave: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 211 (20261655000000, a loja nova so vende o que confirmou: o corpo de forma_de_pagamento_aceita, a funcao e o gatilho da
// entrega na cidade e dois booleanos no fim da vitrine). Somente catalogo: nenhuma le a ficha nem pedido (a trava das lojas que ja
// venderam mora na propria migration). A 211a espera os corpos desta (md5), o gatilho e as 50 colunas; a 211b, o vigente (1174) ou o
// desta, as colunas da 1652 e a vitrine de 48 (ou 50). Rol de 5 na 211a, de 4 na 211b.
const ROL_DA_211A = [
  "controle: funcoes de public visiveis a este papel",
  "forma_de_pagamento_aceita: corpo exato (md5), pagar na entrega so com a confirmacao, atributos de sempre",
  "a_loja_so_entrega_na_cidade_o_que_confirmou: corpo exato (md5), SECURITY DEFINER, EXECUTE so do dono",
  "tr_a_loja_so_entrega_o_confirmado: ligado em marketplace_orders com a definicao exata",
  "v_store_config: as 50 colunas (os dois booleanos no fim), security_invoker e leitura publica",
];
const ROL_DA_211B = [
  "forma_de_pagamento_aceita: corpo da 20261174000000 ou desta (md5), atributos de sempre",
  "store_config: entrega_confirmada_em e pagamento_confirmado_em da 20261652000000 (timestamptz, anulaveis, sem default)",
  "v_store_config: as 48 colunas da 20261310000000 (ou as 50 desta), security_invoker",
  "tr_a_loja_so_entrega_o_confirmado: ausente, ou o desta (reaplicacao)",
];
// Lote 218 (20261662000000, o lucro do ranking so desconta o reembolso que saiu, e o frete de ida so quando foi devolvido: o corpo de
// get_admin_analytics_v2). Somente
// catalogo: nenhuma le pedido nem devolucao e nenhuma chama funcao. A 218a espera o corpo desta (md5); a 218b, o vigente (1659) ou o desta.
// Rol de 6 nas duas.
const ROL_DA_218 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_analytics_v2: corpo esperado (md5)",
  "get_admin_analytics_v2: uma so, plpgsql SECURITY DEFINER VOLATILE, search_path=public, assinatura e EXECUTE de sempre",
  "devolucoes (id, status, resolucao_final, valor_reembolso, valor_frete_ida, refund_id, reembolso_manual): as colunas que a conta le",
  "devolucao_itens (devolucao_id, quantidade, valor_unitario, condicao): as colunas que a conta do frete le",
  "order_refunds (id, status): a linha ligada diz se o reembolso saiu",
];
// Lote 215 (20261659000000, a peca de produto excluido fica fora do estoque e o vale nao e dinheiro no ranking: os corpos de
// devolver_estoque, admin_devolucao_concluir, resolver_peca_sem_tamanho e get_admin_analytics_v2). Somente catalogo: nenhuma le pedido,
// devolucao, produto nem peca e nenhuma chama funcao. A 215a espera os quatro corpos desta (md5); a 215b, os vigentes (1653, 1642 e
// 3995) ou os desta. Rol de 7 nas duas.
const ROL_DA_215 = [
  "controle: funcoes de public visiveis a este papel",
  "devolver_estoque: corpo esperado (md5)",
  "admin_devolucao_concluir: corpo esperado (md5)",
  "resolver_peca_sem_tamanho: corpo esperado (md5)",
  "get_admin_analytics_v2: corpo esperado (md5)",
  "as quatro funcoes: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, assinatura e EXECUTE de sempre",
  "produtos (id, deleted_at) e product_variants (id, product_id): as colunas que a regra nova le",
];
// Lote 212 (20261656000000, a visitante deixa o e-mail depois da compra: nascem informar_email_da_visitante, a porta da tela
// "Pedido recebido!", e reivindicar_comprovante_da_visitante, a reserva do comprovante com o teto valendo tambem para pedido pago).
// Somente catalogo: nenhuma le pedido nem contador e nenhuma chama funcao. A 212a espera as duas com o corpo desta (md5); a 212b, as
// duas AUSENTES ou com o corpo desta (reaplicacao). Rol de 4, o mesmo nas duas (as duas funcoes, o teto da 20261217000000 e as colunas
// de marketplace_orders que elas leem).
const ROL_DA_212 = [
  "informar_email_da_visitante: corpo exato (md5), uma so, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE de anon e authenticated (nem PUBLIC nem service_role)",
  "reivindicar_comprovante_da_visitante: corpo exato (md5), uma so, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE so do service_role",
  "o teto de e-mail da 20261217000000: reservar_vaga_de_email e chave_do_destinatario com os corpos dela, liberar_email_de_confirmacao no ar",
  "marketplace_orders: as colunas que as duas leem, com o tipo esperado",
];
// Lote 213 (20261657000000, o produto com todos os tamanhos desligados nao volta a venda sozinho: os corpos de devolver_estoque e de
// admin_devolucao_concluir mudam, um sub-bloco cada, dentro do bloco da 20261653000000). Somente catalogo: nenhuma le pedido, devolucao,
// produto nem peca e nenhuma chama funcao. A 213a espera os corpos desta (md5); a 213b, os da 20261653000000 ou os desta (reaplicacao
// idempotente). Rol de 3, o mesmo nas duas (os dois corpos e os atributos e a ACL de sempre).
const ROL_DA_213 = [
  "devolver_estoque: corpo esperado (md5)",
  "admin_devolucao_concluir: corpo esperado (md5)",
  "devolver_estoque e admin_devolucao_concluir: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, devolver_estoque sem EXECUTE de aplicacao, admin_devolucao_concluir so de authenticated e service_role",
];
// Lote 219 (20261663000000, a despesa nao entra no caixa fechado: fin_lancamento_salvar e fin_lancamento_baixar trocam so o corpo,
// a leitura da sessao aberta passa a travar a linha). A 219a e a 219b tem o MESMO rol de 7 linhas (controle e, para cada funcao, o
// md5, os atributos e a ACL); a 219a espera os corpos desta e a 219b os vigentes de antes (20261654000000). So catalogo: nenhuma le
// lancamento ou sessao de caixa, e nenhuma chama funcao da loja.
const ROL_DA_219 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_lancamento_salvar: corpo exato (md5)",
  "fin_lancamento_salvar: assinatura e atributos conhecidos",
  "fin_lancamento_salvar: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_lancamento_baixar: corpo exato (md5)",
  "fin_lancamento_baixar: assinatura e atributos conhecidos",
  "fin_lancamento_baixar: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 216 (20261660000000, o caixa de ontem aberto nao some do saldo: fin_conta_salvar, fin_caixa_movimentar_com_chave e
// fin_lancamento_cancelar trocam so o corpo). A 216a e a 216b tem o MESMO rol de 10 linhas (controle e, para cada funcao, o md5, os
// atributos e a ACL); a 216a espera os corpos desta e a 216b os vigentes de antes (20261399930000, 20261654000000 e 20261199000000).
// So catalogo: nenhuma le conta, lancamento ou sessao de caixa, e nenhuma chama funcao da loja.
const ROL_DA_216 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_conta_salvar: corpo exato (md5)",
  "fin_conta_salvar: assinatura e atributos conhecidos",
  "fin_conta_salvar: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_caixa_movimentar_com_chave: corpo exato (md5)",
  "fin_caixa_movimentar_com_chave: assinatura e atributos conhecidos",
  "fin_caixa_movimentar_com_chave: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin_lancamento_cancelar: corpo exato (md5)",
  "fin_lancamento_cancelar: assinatura e atributos conhecidos",
  "fin_lancamento_cancelar: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Lote 214 (20261658000000, o frete de ida so volta com reembolso: solicitar_devolucao e devolucao_elegibilidade trocam so o corpo).
// A 214a e a 214b tem o MESMO rol de 7 linhas (controle e, para cada funcao, o md5, os atributos e a ACL); a 214a espera os corpos desta
// e a 214b os vigentes de antes (20261399992000 e 20261405400000). So catalogo: nenhuma le devolucao nem chama as funcoes.
const ROL_DA_214 = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_elegibilidade: corpo exato (md5)",
  "devolucao_elegibilidade: uma so, assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, retorno jsonb)",
  "devolucao_elegibilidade: EXECUTE authenticated, sem PUBLIC ou anon",
  "solicitar_devolucao: corpo exato (md5)",
  "solicitar_devolucao: uma so, assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, retorno jsonb)",
  "solicitar_devolucao: EXECUTE authenticated, sem PUBLIC ou anon",
];
// Migration 20261711000000. Mesmo catálogo fechado antes e depois.
const ROL_DA_220 = [
  "desistencias_por_contato: estrutura privada e RLS",
  "desistencias_por_contato: dependencias no esquema",
  "registrar_desistencia_por_contato: corpo, assinatura e privilegios",
  "admin_desistencias_listar: corpo, assinatura e privilegios",
  "admin_desistencia_marcar: corpo, assinatura e privilegios",
];

// Lote 217 (20261661000000, a loja que saiu pausa o pedido novo: motivo_da_loja_nao_aceitar_pedido ganha o ramo da cancelada com a pausa
// ligada). A 217a e a 217b tem o MESMO rol de 5 linhas. Somente catalogo: nenhuma linha do cartao nem da pausa e lida e o motivo nao e
// chamado. A 217a espera o corpo desta (md5); a 217b, o da 20261600000000 ou o desta (reaplicacao idempotente). As duas exigem a fechadura
// e o gatilho do pedido da 1600, que transformam 'vendas_pausadas' em recusa.
const ROL_DA_217 = [
  "motivo_da_loja_nao_aceitar_pedido: corpo exato (md5)",
  "motivo_da_loja_nao_aceitar_pedido: uma so, plpgsql SECURITY DEFINER STABLE, retorno text, search_path fixo e EXECUTE de ninguem",
  "a_loja_aceita_pedido_novo: a fechadura da 20261600000000 (md5), que recusa vendas_pausadas",
  "tr_a_loja_aceita_pedido_novo: BEFORE INSERT por linha em marketplace_orders com o WHEN do balcao, chama a fechadura, ligado",
  "pausa_de_vendas: a tabela de linha unica da 20261600000000 (4 colunas)",
];

// Lote 221: os estados antes/depois medem as duas portas de OTP, só no catálogo.
const ROL_DA_221 = [
  "controle: funcoes de public visiveis a este papel",
  "generate_order_otp_v2: corpo exato (md5)",
  "generate_order_otp_v2: assinatura e atributos conhecidos",
  "generate_order_otp_v2: EXECUTE esperado",
  "get_orders_by_otp_v2: corpo exato (md5)",
  "get_orders_by_otp_v2: assinatura e atributos conhecidos",
  "get_orders_by_otp_v2: EXECUTE esperado",
];

const ROL_DA_223 = [
  "controle: tabelas e indice de resposta conhecidos",
  "answer_question_if_current: corpo (md5)",
  "answer_question_if_current: assinatura, atributos e ACL",
  "questions: CHECK de pergunta nao vazia",
];

const ROL_DA_225 = [
  "reivindicar_email_de_confirmacao: corpo exato (md5), assinatura e EXECUTE so do service_role",
  "reivindicar_comprovante_da_visitante: corpo exato (md5), assinatura e EXECUTE so do service_role",
  "generate_order_otp_v2: corpos conhecidos (md5), assinatura e EXECUTE so do service_role",
];

// Lote 226: só o corpo de emissão muda; a consulta do código não muda.
const ROL_DA_226 = [
  "controle: funcoes de public visiveis a este papel",
  "generate_order_otp_v2: corpo exato (md5)",
  "generate_order_otp_v2: assinatura e atributos conhecidos",
  "generate_order_otp_v2: EXECUTE esperado",
];

// 20261674000000: a RPC antiga fica intacta; a nova tem md5, assinatura e ACL conferidos.
const ROL_DA_227 = [
  "solicitar_estorno_com_chave: corpo e assinatura originais",
  "solicitar_estorno_com_estado_visto: corpo, assinatura e EXECUTE so de authenticated",
];

// Lote 228: mesmo rol antes e depois, apenas catálogo.
const ROL_DA_228 = [
  "controle: funcoes de public visiveis a este papel",
  "fin__caixa_calculo: corpo conhecido e porta esperada",
  "fin__movimentos: corpo conhecido e porta esperada",
  "fin_dre: corpo conhecido e porta esperada",
  "registrar_estorno_externo_do_mp: corpo conhecido e porta esperada",
  "registrar_estorno_manual: corpo conhecido e porta esperada",
  "admin_devolucao_reembolso_por_fora: corpo conhecido e porta esperada",
  "admin_devolucao_concluir: corpo conhecido e porta esperada",
  "fin__conta_da_saida: corpo conhecido e porta esperada",
  "admin_devolucao_reembolso_por_fora_com_origem: corpo conhecido e porta esperada",
  "admin_devolucao_concluir_com_origem: corpo conhecido e porta esperada",
  "registrar_estorno_manual_com_origem: corpo conhecido e porta esperada",
  "devolucoes: colunas nullable e dominio da origem",
  "marketplace_orders: coluna nullable e dominio da origem",
  "vinculo unico de devolucao ao estorno do MP",
  "aviso do MP: RLS e leitura reservada ao admin",
];

// Lote 229: histórico privado da política, mesmas linhas antes e depois.
const ROL_DA_229 = [
  "controle: funcoes de public visiveis a este papel",
  "devolucao_elegibilidade: corpo conhecido e porta esperada",
  "solicitar_devolucao: corpo conhecido e porta esperada",
  "renomear_categoria: corpo conhecido e porta esperada",
  "devolucao__politica_do_pedido: corpo conhecido e porta esperada",
  "devolucao__registrar_versao_da_politica: corpo conhecido e porta esperada",
  "politica_devolucao_versoes: estrutura privada, RLS e indice de vigencia",
  "politica_devolucao: gatilho AFTER INSERT OR UPDATE em funcionamento",
];

// Lote 230: o gatilho do sino é aditivo; a ficha anterior exige que ambos os objetos novos estejam ausentes.
const ROL_DA_230 = [
  "controle: funcoes de public visiveis a este papel",
  "base: confirmacao por parcela e aviso da devolucao de produto",
  "estorno_cancelado_avisa_cliente: corpo e acesso privado",
  "order_refunds: gatilho adiado no carimbo da parcela",
];

// Lote 231: só catálogo, mesmo rol antes e depois.
const ROL_DA_231 = [
  "controle: catalogo publico visivel",
  "get_admin_analytics_v2: corpo esperado (md5)",
  "get_admin_analytics_v2: assinatura, atributos e EXECUTE de sempre",
  "devolucoes.origem_saida: coluna text existente",
];

// Lote 232: a ficha pré-apply inclui só uma contagem agregada além do catálogo.
const ROL_DA_232A = [
  "controle: catalogo publico visivel",
  "fin__movimentos: corpo esperado (md5)",
  "fin__movimentos: assinatura, atributos e EXECUTE de sempre",
  "devolucoes: data da saida e vinculo unico do MP",
];

const ROL_DA_234 = [
  "controle: funções públicas visíveis",
  ...[
    "public.expirar_pedidos_vencidos()",
    "public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)",
    "public.get_orders_by_otp_v2(text,text,text,text)",
  ].flatMap((assinatura) => [
    `${assinatura}: corpo`,
    `${assinatura}: atributos e acesso`,
  ]),
];

const ROL_DA_235 = [
  "controle: RLS ativa em reviews",
  "reviews: unica politica de INSERT ou ALL",
  "reviews_insert_policy: papel e condicao de entrada",
];

// Lote 236 (20261683000000, a troca baixa do estoque a peca entregue): so catalogo; a 236b mede a base (os quatro corpos vigentes)
// e a ausencia do objeto novo, a 236a a assinatura nova, os corpos desta e a tabela so de leitura do admin atual.
const ROL_DA_236A = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_concluir: uma assinatura so, com p_entregues, corpo desta e EXECUTE de sempre",
  "admin_devolucao_concluir_com_origem: uma assinatura so, repassa p_entregues, EXECUTE so do painel",
  "fin_dre e get_admin_analytics_v2: corpos que contam a peca entregue",
  "devolucao_itens_entregues: RLS, so leitura do admin atual, sem escrita",
];
const ROL_DA_236B = [
  "controle: funcoes de public visiveis a este papel",
  "base: as quatro funcoes nos corpos vigentes (1659, 1675 e 1678)",
  "admin_devolucao_concluir: assinatura com p_entregues",
  "devolucao_itens_entregues: tabela da peca entregue",
];

// Lote 237: histórico privado da categoria do produto, mesmas linhas antes e depois.
const ROL_DA_237 = [
  "controle: funcoes de public visiveis a este papel",
  "solicitar_devolucao: corpo conhecido e porta esperada",
  "renomear_categoria: corpo conhecido e porta esperada",
  "devolucao__produto_sem_troca: corpo conhecido e porta esperada",
  "registrar_historico_de_categoria: corpo conhecido e porta esperada",
  "produto_historico_categoria: estrutura privada, RLS, chave do produto e indice de vigencia",
  "produtos: gatilho AFTER INSERT OR UPDATE OF categoria em funcionamento",
];

// 20261686000000: as portas do Ja estornei marcam a transacao; o gatilho do sino so avisa com a marca.
const ROL_DA_239 = [
  "controle: funcoes de public visiveis a este papel",
  "base: colunas do pedido e sininho",
  "registrar_estorno_manual: corpo (md5)",
  "registrar_estorno_manual_apos_espera: corpo (md5)",
  "registrar_estorno_manual_com_origem: estorna pela porta de sempre (md5)",
  "as tres portas: atributos e EXECUTE so do lojista",
  "estorno_manual_avisa_cliente: corpo e acesso privado",
  "marketplace_orders: gatilho do aviso da devolucao por fora",
];

// Lote 241 (20261688000000, o Inicio desconta o que pode ja ter saido: painel_inicio redefinida, sem objeto novo). A 241a e as 6 primeiras
// linhas da 241b sao so catalogo (controle; painel_inicio corpo exato, atributos e ACL; fin_dre; pedido__saldo_a_estornar, que o corpo
// novo chama); a 241a espera o corpo desta e a 241b o da 20261402000000. A 241b soma UMA contagem agregada (pedidos do cartao com estorno
// falhou/recusado), sem devolver dado de pedido.
const ROL_DA_241 = [
  "controle: funcoes de public visiveis a este papel",
  "painel_inicio: corpo exato (md5)",
  "painel_inicio: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  "fin_dre: devolve lucro_liquido e receita_liquida",
  "pedido__saldo_a_estornar: uma so, devolve numeric e o dono de painel_inicio executa",
];

// Lote 242 (20261689000000, a devolucao em duas partes fecha o pedido: concluir_estorno redefinida, sem objeto novo). A 242a e a 242b sao
// so catalogo, com o MESMO rol (controle; concluir_estorno corpo exato, atributos e ACL; order_refund_prova, as marcas que o corpo novo le);
// a 242a espera o corpo desta e a 242b o da 20261270000000. Sem contagem: o por fora parcial mora em order_refund_prova, fechada a todo papel.
const ROL_DA_242 = [
  "controle: funcoes de public visiveis a este papel",
  "concluir_estorno: corpo exato (md5)",
  "concluir_estorno: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)",
  "concluir_estorno: EXECUTE so do service_role, sem PUBLIC, anon ou authenticated",
  "order_refund_prova: as marcas que o corpo le existem e o dono de concluir_estorno as le",
];

// Lote 243 (20261690000000, o lucro tira o dinheiro do pedido cancelado: fin_dre redefinida, sem objeto novo). A 243a e as 5 primeiras
// linhas da 243b sao so catalogo (controle; fin_dre corpo exato, atributos e ACL; fin__movimentos, que o corpo novo le); a 243a espera o
// corpo desta e a 243b o da 20261683000000. A 243b soma DUAS contagens agregadas (pedidos e meses que a regra nova muda), sem devolver
// dado de pedido.
const ROL_DA_243 = [
  "controle: funcoes de public visiveis a este papel",
  "fin_dre: corpo exato (md5)",
  "fin_dre: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "fin_dre: EXECUTE authenticated, sem PUBLIC ou anon",
  "fin__movimentos: devolve pedido_id, origem, status, valor e data_competencia",
];

// Lote 244 (20261691000000, a taxa de devolucao nao conta o cancelado antes do envio: crm_visao redefinida, sem objeto novo). A 244a e as 4
// primeiras linhas da 244b sao so catalogo (controle; crm_visao corpo exato, atributos e ACL); a 244a espera o corpo desta e a 244b o da
// 20261232000000. A 244b soma DUAS contagens agregadas (pedidos e meses que saem da taxa), sem devolver dado de pedido.
const ROL_DA_244 = [
  "controle: funcoes de public visiveis a este papel",
  "crm_visao: corpo exato (md5)",
  "crm_visao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)",
  "crm_visao: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];

// Lote 245 (20261692000000, os avisos da cliente nao afirmam o que nao se sabe): o sino do pagamento depois do cancelamento
// redefinido (so a frase) e o aviso NOVO do reembolso de devolucao que falha. A 245a e as 6 primeiras linhas da 245b sao so
// catalogo; a 245a espera os corpos desta e a 245b o da 20261027000000 e a ausencia do aviso novo. A 245b soma UMA contagem
// agregada (devolucoes concluidas com reembolso pelo Mercado Pago ainda em andamento), sem devolver dado de devolucao.
const ROL_DA_245 = [
  "controle: funcoes de public visiveis a este papel",
  "notifica_cliente_de_mudanca_de_pagamento: corpo (md5)",
  "notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado",
  "devolucao__avisar_reembolso: auxiliar do sino da devolucao (md5)",
  "devolucao_avisa_reembolso_com_problema: corpo e acesso privado",
  "order_refunds: gatilho do aviso de reembolso com problema",
];

// Lote 246 (20261693000000, o aviso em massa nao conta a equipe da loja: get_segmented_push_targets e get_segmented_push_count redefinidas,
// sem objeto novo). A 246a e as 7 primeiras linhas da 246b sao so catalogo (controle; para cada funcao, corpo exato, atributos e ACL); a 246a
// espera os corpos desta e a 246b os da 20261199000000. A 246b soma UMA contagem agregada (inscricoes push de contas com papel de equipe
// em profiles), sem devolver dado de ninguem.
const ROL_DA_246 = [
  "controle: funcoes de public visiveis a este papel",
  "get_segmented_push_targets: corpo exato (md5)",
  "get_segmented_push_targets: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)",
  "get_segmented_push_targets: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  "get_segmented_push_count: corpo exato (md5)",
  "get_segmented_push_count: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)",
  "get_segmented_push_count: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
];

// Lote 247 (20261694000000, o banco diz o seu nivel: nasce public.nivel_do_banco(), o maior numero de migration do ledger, lido pelo
// porteiro com a chave publica). Somente catalogo: nenhuma le linha do ledger e nenhuma chama a funcao. A 247a espera a funcao com o
// corpo desta (md5), os atributos e a ACL; a 247b, a funcao AUSENTE (ou com o corpo desta, reaplicacao). Rol de 5, o mesmo nas duas.
const ROL_DA_247 = [
  "controle: funcoes de public visiveis a este papel",
  "nivel_do_banco: corpo exato (md5)",
  "nivel_do_banco: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path vazio, bigint, uma so)",
  "nivel_do_banco: EXECUTE anon e authenticated, sem PUBLIC nem service_role",
  "o ledger supabase_migrations.schema_migrations tem a coluna version em texto",
];

// Lote 248 (20261695000000, a saude da loja conta os aparelhos do aviso de pedido novo: saude_da_loja() redefinida, sem objeto novo). A 248a e a
// 248b sao so catalogo, com as MESMAS 4 linhas (controle; corpo exato (md5), atributos e ACL de saude_da_loja); a 248a espera o corpo desta
// migration e a 248b o da 20261500000000 (a base vigente). Nao leem inscricao, perfil nem pedido.
const ROL_DA_248 = [
  "controle: funcoes de public visiveis a este papel",
  "saude_da_loja: corpo exato (md5)",
  "saude_da_loja: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, pg_temp, uma so)",
  "saude_da_loja: EXECUTE anon e authenticated, sem PUBLIC ou service_role",
];

// Lote 249 (20261696000000, o pedido sem item e recusado: create_marketplace_order_v23 e v24 ganham DUAS guardas, o passo 0-ter-bis e o 0-ter-ter; sem objeto novo).
// A 249a e a 249b tem o MESMO rol de 9 linhas (controle e, para cada funcao, corpo exato (md5), as duas guardas uma vez cada, atributos e ACL); a 249a espera os corpos da migration nova e a 249b os vigentes de
// antes (os da 20261399997000). So catalogo: nenhuma le pedido, item nem cliente e nenhuma chama as funcoes.
const ROL_DA_249 = [
  "controle: funcoes de public visiveis a este papel",
  ...["create_marketplace_order_v23", "create_marketplace_order_v24"].flatMap(
    (f) => [
      `${f}: corpo exato (md5)`,
      `${f}: o corpo recusa o pedido sem item e o item malformado (as duas guardas, uma vez cada)`,
      `${f}: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)`,
      `${f}: EXECUTE para anon, authenticated e service_role, sem PUBLIC`,
    ],
  ),
];

// Lote 250 (20261698000000, a devolucao inteira devolve o que foi pago: solicitar_devolucao redefinida, sem objeto novo). A 250a e a 250b sao so
// catalogo, com o MESMO rol (controle; solicitar_devolucao corpo exato, atributos e ACL); a 250a espera o corpo desta e a 250b o da 20261684000000.
// Sem contagem: o que ja foi devolvido nao muda (a migration nao grava dado), so a PROXIMA devolucao do pedido inteiro fecha no pago.
const ROL_DA_250 = [
  "controle: funcoes de public visiveis a este papel",
  "solicitar_devolucao: corpo exato (md5)",
  "solicitar_devolucao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)",
  "solicitar_devolucao: EXECUTE de authenticated, sem PUBLIC nem anon",
];

// Lote 251 (20261700000000, o comprovante aguenta o dia forte: as duas reservas do comprovante tiram o teto da loja de uma funcao so, nasce
// public.teto_diario_do_comprovante_na_loja() e a pergunta public.o_teto_do_comprovante_da_loja_foi_atingido()). Somente catalogo: nenhuma le
// pedido nem contador e nenhuma chama funcao. A 251a espera os quatro corpos desta (md5), os atributos e a ACL; a 251b, as duas reservas com o
// corpo da 20261672000000 e as duas funcoes novas AUSENTES. Rol de 9, o mesmo nas duas.
const ROL_DA_251 = [
  "controle: funcoes de public visiveis a este papel",
  "reivindicar_email_de_confirmacao: corpo exato (md5)",
  "reivindicar_comprovante_da_visitante: corpo exato (md5)",
  "as duas reservas: uma so cada, assinatura, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE so do service_role",
  "teto_diario_do_comprovante_na_loja: corpo exato (md5)",
  "teto_diario_do_comprovante_na_loja: uma so, atributos (plpgsql, STABLE, search_path=public, integer, sem argumento) e EXECUTE so do service_role",
  "o_teto_do_comprovante_da_loja_foi_atingido: corpo exato (md5)",
  "o_teto_do_comprovante_da_loja_foi_atingido: uma so, atributos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, boolean, sem argumento) e EXECUTE so do service_role",
  "a tabela dos contadores e reservar_vaga_de_email, como a 20261217000000 deixou",
];

// Lote 252 (20261701000000, o dinheiro sem registro fica anotado: a tabela fechada pagamentos_sem_registro e a porta da edge
// anotar_pagamento_sem_registro so do service_role). So objetos NOVOS, sem corpo anterior. Somente catalogo: nenhuma le linha da tabela e nenhuma
// chama a porta. A 252a prova o estado novo (6 itens); a 252b prova os dois objetos ausentes e os papeis que o pre-voo exige (4 itens).
const ROL_DA_252A = [
  "controle: catalogo publico visivel",
  "pagamentos_sem_registro: tabela comum com as 9 colunas, a chave (mp_id) e os 5 CHECKs desta migration, sem default",
  "pagamentos_sem_registro: RLS ligada sem FORCE e sem politica; nenhum privilegio de tabela nem de coluna para PUBLIC, anon, authenticated e service_role",
  "anotar_pagamento_sem_registro: uma so, com o corpo desta migration (md5), plpgsql, SECURITY DEFINER, VOLATILE, search_path fixo, (text, uuid, text, numeric, text) devolve text",
  "anotar_pagamento_sem_registro: EXECUTE so do service_role (PUBLIC, anon e authenticated nao)",
  "a funcao tem o mesmo dono da tabela",
];
const ROL_DA_252B = [
  "controle: catalogo publico visivel",
  "pagamentos_sem_registro: a tabela ainda NAO existe",
  "anotar_pagamento_sem_registro: ainda NAO existe (nenhuma funcao com esse nome em public)",
  "os papeis anon, authenticated e service_role existem (a base que o pre-voo exige)",
];

// Lote 256 (20261703000000, o pedido de conta sem aceite vence em 7 dias: expirar_pedidos_vencidos e pedido__mudar_status_com_etapa trocam o corpo da
// 20261681000000). Somente catalogo: nenhuma le pedido nem chama funcao (chamar a varredura cancelaria pedido). A 256a espera os dois corpos desta
// (md5); a 256b, os dois da 20261681000000. Rol de 4, o mesmo nas duas.
const ROL_DA_256 = [
  "controle: funcoes de public visiveis a este papel",
  "expirar_pedidos_vencidos: corpo exato (md5)",
  "pedido__mudar_status_com_etapa: corpo exato (md5)",
  "as duas funcoes: uma so cada, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE sem anon, authenticated nem PUBLIC (a pedido__mudar_status_com_etapa tambem sem service_role)",
];

// Lote 257 (20261704000000, a conta com 3 pedidos pelo app sem pagar espera 24 h: a funcao do gatilho BEFORE INSERT de marketplace_orders e o
// gatilho tr_pedido_pelo_app_sem_pagar_tem_limite). Somente catalogo: nenhuma le pedido, conta ou cliente e nenhuma chama funcao. A 257a espera
// o corpo desta (md5), os atributos, o EXECUTE so do dono e o gatilho com a definicao exata; a 257b, os dois AUSENTES e as premissas do pre-voo.
// Rol de 6, o mesmo nas duas.
const ROL_DA_257 = [
  "controle: funcoes de public visiveis a este papel",
  "a_conta_nao_acumula_pedido_pelo_app_sem_pagar: corpo exato (md5)",
  "a_conta_nao_acumula_pedido_pelo_app_sem_pagar: uma so, SECURITY DEFINER plpgsql VOLATILE, search_path fixo, retorno trigger e EXECUTE so do dono",
  "tr_pedido_pelo_app_sem_pagar_tem_limite: ligado em marketplace_orders com a definicao exata",
  "marketplace_orders e marketplace_order_history: as colunas que a regra le, nos tipos esperados",
  "create_marketplace_order_v24: existe, uma so",
];

// Lote 254 (20261705000000, a gestao le ha quantos dias o pedido de privacidade espera: UMA funcao NOVA, privacidade_da_loja_para_a_gestao(p_chave text); saude_da_loja()
// NAO muda). A 254a e a 254b sao so catalogo, com as MESMAS 6 linhas (controle; corpo exato (md5), atributos e ACL da funcao nova; as duas tabelas que ela le; e a leitura
// publica sem privacidade_dias). Nao leem o hash da chave nem pedido de privacidade e nao chamam funcao nenhuma (a porta pede a chave da loja, que a ficha nao tem).
const ROL_DA_254 = [
  "controle: funcoes de public visiveis a este papel",
  "privacidade_da_loja_para_a_gestao: corpo exato (md5)",
  "privacidade_da_loja_para_a_gestao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, pg_temp, p_chave text, jsonb, uma so)",
  "privacidade_da_loja_para_a_gestao: EXECUTE anon e authenticated, sem PUBLIC nem service_role",
  "as tabelas que ela le: assinatura_da_loja_chave (forma da 20261399998000) e pedidos_de_privacidade (situacao, criado_em)",
  "saude_da_loja: a leitura publica nao expoe privacidade_dias (corpo da 20261695000000 antes; sem a palavra depois)",
];

// Lote 258 (20261706000000, analise por categoria filtra pedidos antes: get_category_analytics move `pedidos` para antes de `itens`,
// evitando varrer 100% de marketplace_order_items fora do periodo sem mudar assinatura, ACL nem a invariante do centavo). Somente catalogo;
// rol fechado de 4 linhas, o mesmo na 258a e na 258b.
const ROL_DA_258 = [
  "controle: funcoes de public visiveis a este papel",
  "get_category_analytics: corpo exato (md5)",
  "get_category_analytics: assinatura e atributos conhecidos",
  "get_category_analytics: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
];

// Lote 260 (20261707000000, indices aditivos puros para banco grande — Grupo 1 escala 300: 4 indices em marketplace_orders, 1 em
// marketplace_order_history, 1 covering com INCLUDE em devolucoes e 1 parcial em reviews). Somente catalogo, sem leitura de linha.
// A 260a confere os 7 indices validos com a definicao canonica PG 17 (8 linhas); a 260b confere os 7 nomes ausentes e a base do pre-voo (9 linhas).
const ROL_DA_260A = [
  "controle: catalogo publico visivel",
  "idx_marketplace_orders_entregues_sem_pagamento: indice parcial valido em marketplace_orders (updated_at DESC, id) WHERE status delivered e payment_status nulo",
  "idx_marketplace_orders_cancelados_pagos: indice parcial valido em marketplace_orders (payment_status, paid_at) WHERE status cancelled e payment_status pago",
  "idx_marketplace_orders_reconciliacao_pendente: indice parcial valido em marketplace_orders (expires_at DESC) WHERE gateway_payment_id nao nulo, paid_at nulo e payment_status aguardando ou expirado",
  "idx_marketplace_orders_payment_status_created_id: indice valido em marketplace_orders (payment_status, created_at DESC, id)",
  "idx_order_history_cancelado_por_pedido: indice parcial valido em marketplace_order_history (order_id, created_at DESC NULLS LAST) WHERE new_status cancelled",
  "idx_devolucoes_reembolso_manual_concluida: indice parcial covering valido em devolucoes (order_id) INCLUDE (valor_reembolso) WHERE status concluida e reembolso_manual",
  "idx_reviews_status_pendente: indice parcial valido em reviews (created_at DESC) WHERE status pendente",
];
const ROL_DA_260B = [
  "controle: catalogo publico visivel",
  "idx_marketplace_orders_entregues_sem_pagamento: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_marketplace_orders_cancelados_pagos: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_marketplace_orders_reconciliacao_pendente: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_marketplace_orders_payment_status_created_id: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_order_history_cancelado_por_pedido: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_devolucoes_reembolso_manual_concluida: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_reviews_status_pendente: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "a base que o pre-voo exige: marketplace_orders, marketplace_order_history, devolucoes e reviews com as colunas e tipos lidos",
];

// Lote 261 (20261708000000, indices aditivos puros para banco grande — Fase 2 escala 300: T48-04 + apoio a 1682: 1 indice parcial
// em marketplace_orders (user_id, id) WHERE status = 'delivered' e 1 indice em questions (created_at DESC)). Somente catalogo, sem leitura de linha.
// A 261a confere os 2 indices validos com a definicao canonica PG 17 (3 linhas); a 261b confere os 2 nomes ausentes e a base do pre-voo (4 linhas).
const ROL_DA_261A = [
  "controle: catalogo publico visivel",
  "idx_marketplace_orders_user_delivered: indice parcial valido em marketplace_orders (user_id, id) WHERE status delivered",
  "idx_questions_created_at_desc: indice valido em questions (created_at DESC)",
];
const ROL_DA_261B = [
  "controle: catalogo publico visivel",
  "idx_marketplace_orders_user_delivered: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "idx_questions_created_at_desc: ainda NAO existe (nenhuma relacao com esse nome em public)",
  "a base que o pre-voo exige: marketplace_orders e questions com as colunas e tipos lidos",
];

// Lote 262 (20261709000000, Escala 300 — T48-01: encapsula auth.uid() em (SELECT auth.uid()) na policy RLS
// order_refunds_cliente_le via ALTER POLICY sem DROP POLICY). Somente catalogo, sem leitura de linha nem ledger.
// A 262a confere a policy encapsulada e zero policies em public com auth.uid() nu (5 linhas); a 262b confere o estado vigente pre-1709 (5 linhas).
const ROL_DA_262A = [
  "controle: catalogo publico visivel",
  "public.order_refunds: tabela com RLS ligada e sem FORCE",
  "order_refunds_cliente_le: SELECT permissiva para authenticated com WITH CHECK nulo",
  "order_refunds_cliente_le: USING encapsula (SELECT auth.uid()) (InitPlan da 20261709000000)",
  "schema public: zero policies RLS vivas com auth.uid() nu fora de subselect",
];
const ROL_DA_262B = [
  "controle: catalogo publico visivel",
  "public.order_refunds: tabela com RLS ligada, sem FORCE e colunas do pre-voo",
  "order_refunds_cliente_le: existe como SELECT permissiva para authenticated e WITH CHECK nulo",
  "order_refunds_cliente_le: USING no estado vigente anterior a 20261709000000 (auth.uid() nu, ainda nao aplicada)",
  "order_refunds: exatamente as duas policies conhecidas (order_refunds_admin_all e order_refunds_cliente_le)",
];

// Lote 263 (20261710000000, Escala 300 Banco Fase 3 — T48-02, T48-03, T48-04: hardening e otimizacao das 4 RPCs
// paginadas e metricas do painel: get_admin_orders_paged, get_admin_questions_paged, get_admin_reviews_paged e
// get_reviews_metrics). Somente catalogo; rol fechado de 13 linhas, o mesmo na 263a e na 263b.
const ROL_DA_263 = [
  "controle: funcoes de public visiveis a este papel",
  "get_admin_orders_paged: corpo exato (md5)",
  "get_admin_questions_paged: corpo exato (md5)",
  "get_admin_reviews_paged: corpo exato (md5)",
  "get_reviews_metrics: corpo exato (md5)",
  "get_admin_orders_paged: assinatura e atributos conhecidos",
  "get_admin_questions_paged: assinatura e atributos conhecidos",
  "get_admin_reviews_paged: assinatura e atributos conhecidos",
  "get_reviews_metrics: assinatura e atributos conhecidos",
  "get_admin_orders_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
  "get_admin_questions_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
  "get_admin_reviews_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
  "get_reviews_metrics: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
];

// Lote 264 (20261712000000, os numeros do CRM e do painel fecham com a lista: crm__pedidos_nao_pagos, get_admin_analytics_v2,
// get_category_analytics e crm_visao). Somente catalogo; rol fechado de 13 linhas, o mesmo na 264a e na 264b.
const ROL_DA_264 = [
  "controle: funcoes de public visiveis a este papel",
  "crm__pedidos_nao_pagos: corpo exato (md5)",
  "get_admin_analytics_v2: corpo exato (md5)",
  "get_category_analytics: corpo exato (md5)",
  "crm_visao: corpo exato (md5)",
  "crm__pedidos_nao_pagos: assinatura e atributos conhecidos",
  "get_admin_analytics_v2: assinatura e atributos conhecidos",
  "get_category_analytics: assinatura e atributos conhecidos",
  "crm_visao: assinatura e atributos conhecidos",
  "crm__pedidos_nao_pagos: EXECUTE conhecido (service_role sim, sem PUBLIC ou anon, authenticated como a migration deixa)",
  "get_admin_analytics_v2: EXECUTE conhecido (service_role sim, sem PUBLIC ou anon, authenticated como a migration deixa)",
  "get_category_analytics: EXECUTE conhecido (service_role sim, sem PUBLIC ou anon, authenticated como a migration deixa)",
  "crm_visao: EXECUTE conhecido (service_role sim, sem PUBLIC ou anon, authenticated como a migration deixa)",
];

// Lote 267 (20261715000000, a devolucao aguenta nao ter dono) e lote 268 (20261716000000, a loja registra a devolucao do
// pedido pago na mao). Somente catalogo; rol fechado de 7 linhas (267a/267b), 9 (268a) e 6 (268b).
const ROL_DA_267A = [
  "controle: funcoes de public visiveis a este papel",
  "as duas funcoes de aviso: uma assinatura cada, plpgsql SECURITY DEFINER, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated",
  "devolucao__avisar_reembolso: corpo exato (md5), cala quando a devolucao nao tem dono",
  "devolucao_avisa_o_cliente: corpo exato (md5), cala quando a devolucao nao tem dono",
  "devolucoes.origem: text NOT NULL, DEFAULT cliente, com os CHECKs de origem e de dono validados",
  "devolucoes.user_id aceita nulo (venda de balcao sem conta)",
  "tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao",
];
const ROL_DA_267B = [
  "controle: funcoes de public visiveis a este papel",
  "as duas funcoes de aviso: uma assinatura cada, plpgsql SECURITY DEFINER, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated",
  "devolucao__avisar_reembolso: corpo vigente da 20261225000000 (md5)",
  "devolucao_avisa_o_cliente: corpo vigente da 20261645000000 (md5)",
  "devolucoes.origem: ausente, ou ja no formato desta migration (text NOT NULL DEFAULT cliente, sobra de rollback)",
  "devolucoes.user_id e obrigatorio (NOT NULL), como antes",
  "tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao",
];
const ROL_DA_268A = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_registrar_na_loja: EXECUTE so de authenticated",
  "admin_devolucao_registrar_na_loja: corpo exato (md5), so admin atual",
  "as guardas de aviso sem dono (20261715000000) estao no ar",
  "devolucao__abrir: corpo exato (md5), a mesma conta para a cliente e para a loja",
  "devolucao__abrir: ninguem da API executa",
  "devolucao__abrir: uma so, plpgsql SECURITY INVOKER VOLATILE, retorno jsonb, search_path=public",
  "solicitar_devolucao: EXECUTE como antes (authenticated e service_role; PUBLIC e anon nao)",
  "solicitar_devolucao: o corpo e a chamada a devolucao__abrir (md5)",
];
const ROL_DA_268B = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_registrar_na_loja: ausente (nenhuma assinatura)",
  "as portas que a loja usa existem (decidir, registrar, historico, is_admin, is_admin_atual)",
  "devolucao__abrir: ausente (nenhuma assinatura)",
  "solicitar_devolucao: EXECUTE como hoje (authenticated e service_role; PUBLIC e anon nao)",
  "solicitar_devolucao: corpo vigente da 20261698000000 (md5)",
];

// Lote 269 (20261717000000, o aviso do pagamento fora do prazo diz que a loja devolve). So catalogo; rol fechado de 3
// linhas, o mesmo nas duas consultas (269a depois, 269b antes).
const ROL_DA_269 = [
  "controle: funcoes de public visiveis a este papel",
  "notifica_cliente_de_mudanca_de_pagamento: corpo (md5)",
  "notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado",
];

// Lote 270 (20261718000000, a loja desfaz o registro de devolucao: duas funcoes novas). Somente catalogo; rol fechado de 8
// linhas (270a) e 4 (270b).
const ROL_DA_270A = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_desfazer_registro: corpo exato (md5)",
  "admin_devolucao_desfazer_registro: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno jsonb, search_path=public",
  "admin_devolucao_desfazer_registro: EXECUTE so de authenticated",
  "devolucoes_desfeitas_pela_loja: corpo exato (md5)",
  "devolucoes_desfeitas_pela_loja: uma so, plpgsql SECURITY DEFINER STABLE, retorno jsonb, search_path=public",
  "devolucoes_desfeitas_pela_loja: EXECUTE so de authenticated",
  "as portas que o desfazer usa estao no ar (aviso sem dono, registro da loja, historico, is_admin, is_admin_atual)",
];
const ROL_DA_270B = [
  "controle: funcoes de public visiveis a este papel",
  "admin_devolucao_desfazer_registro: ausente (nenhuma assinatura)",
  "devolucoes_desfeitas_pela_loja: ausente (nenhuma assinatura)",
  "as portas que o desfazer usa estao no ar (aviso sem dono, registro da loja, historico, is_admin, is_admin_atual)",
];

// Lote 266 (20261714000000, a desistencia continua visivel no painel: duas portas de leitura).
// Somente catalogo; rol fechado de 3 linhas, o mesmo nas duas consultas (266a depois, 266b antes).
const ROL_DA_266 = [
  "controle: funcoes de public visiveis a este papel",
  "admin_desistencias_conferidas: corpo, assinatura e privilegios",
  "admin_desistencias_dos_pedidos: corpo, assinatura e privilegios",
];

// Lote 265 (20261713000000, desfazer recebimento em dinheiro de caixa fechado recusa: registrar_pagamento_recebido).
// Somente catalogo; rol fechado de 6 linhas em cada consulta (265a depois, 265b antes).
const ROL_DA_265A = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_pagamento_recebido: corpo e o da 20261713000000, com a recusa de caixa fechado (md5)",
  "registrar_pagamento_recebido: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos)",
  "registrar_pagamento_recebido: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
  "registrar_pagamento_recebido: recusa 22023 de dinheiro em caixa fechado (conta da gaveta e janela inclusiva) esta no corpo",
  "registrar_pagamento_recebido: trava a sessao aberta (FOR SHARE) e checa caixa fechado depois de devolucoes e antes do UPDATE que desfaz",
];
const ROL_DA_265B = [
  "controle: funcoes de public visiveis a este papel",
  "registrar_pagamento_recebido: corpo e o vigente da 20261243000000, sem a recusa de caixa fechado (md5)",
  "registrar_pagamento_recebido: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos)",
  "registrar_pagamento_recebido: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)",
  "is_admin() e is_admin_atual() existem (o corpo as chama)",
  "as 18 colunas que o corpo le ou grava existem (pedidos, historico de pagamento, devolucoes e sessoes de caixa)",
];

const ROL_FECHADO_POR_CONSULTA = {
  "220a-conferir-desistencia-por-contato": ROL_DA_220,
  "220b-antes-desistencia-por-contato": ROL_DA_220,
  "234a-conferir-visitante-sem-confirmacao-vence-aplicado": ROL_DA_234,
  "234b-antes-visitante-sem-confirmacao-vence-base-vigente": ROL_DA_234,
  "235a-conferir-so-avalia-quem-recebeu-aplicado": ROL_DA_235,
  "235b-antes-so-avalia-quem-recebeu-base-vigente": ROL_DA_235,
  "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado":
    ROL_DA_236A,
  "236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente":
    ROL_DA_236B,
  "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado": ROL_DA_237,
  "237b-antes-a-categoria-sem-troca-vale-a-da-compra-base-vigente": ROL_DA_237,
  "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado": ROL_DA_239,
  "239b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente": ROL_DA_239,
  "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado":
    ROL_DA_241,
  "241b-antes-o-inicio-desconta-o-que-pode-ja-ter-saido-base-vigente": [
    ...ROL_DA_241,
    "pedidos do dinheiro a devolver com estorno falhou ou recusado nesta loja",
  ],
  "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado":
    ROL_DA_242,
  "242b-antes-a-devolucao-em-duas-partes-fecha-o-pedido-base-vigente":
    ROL_DA_242,
  "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado":
    ROL_DA_243,
  "243b-antes-o-lucro-tira-o-dinheiro-do-pedido-cancelado-base-vigente": [
    ...ROL_DA_243,
    "pedidos pagos e cancelados que passam a descontar no dia do cancelamento nesta loja",
    "meses do resultado em que o desconto do cancelamento cai nesta loja",
  ],
  "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado":
    ROL_DA_244,
  "244b-antes-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-base-vigente":
    [
      ...ROL_DA_244,
      "pedidos pagos e cancelados antes do envio que saem da taxa de devolucao nesta loja",
      "meses da taxa de devolucao que mudam nesta loja",
    ],
  "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado": ROL_DA_245,
  "245b-antes-os-avisos-da-cliente-nao-afirmam-base-vigente": [
    ...ROL_DA_245,
    "devolucoes com reembolso pelo Mercado Pago em andamento nesta loja",
  ],
  "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado": ROL_DA_246,
  "246b-antes-o-aviso-em-massa-nao-conta-a-equipe-base-vigente": [
    ...ROL_DA_246,
    "inscricoes push de contas com papel de equipe em profiles nesta loja (saem das campanhas)",
  ],
  "247a-conferir-o-banco-diz-o-seu-nivel-aplicado": ROL_DA_247,
  "247b-antes-o-banco-diz-o-seu-nivel-ausente": ROL_DA_247,
  "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado":
    ROL_DA_248,
  "248b-antes-a-saude-da-loja-conta-os-aparelhos-do-aviso-base-vigente":
    ROL_DA_248,
  "249a-conferir-o-pedido-sem-item-e-recusado-aplicado": ROL_DA_249,
  "249b-antes-o-pedido-sem-item-e-recusado-base-vigente": ROL_DA_249,
  "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado":
    ROL_DA_250,
  "250b-antes-a-devolucao-inteira-devolve-o-que-foi-pago-base-vigente":
    ROL_DA_250,
  "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado": ROL_DA_251,
  "251b-antes-o-comprovante-aguenta-o-dia-forte-base-vigente": ROL_DA_251,
  "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado": ROL_DA_252A,
  "252b-antes-o-dinheiro-sem-registro-fica-anotado-ausente": ROL_DA_252B,
  "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado":
    ROL_DA_256,
  "256b-antes-o-pedido-de-conta-sem-aceite-vence-em-7-dias-base-vigente":
    ROL_DA_256,
  "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado":
    ROL_DA_257,
  "257b-antes-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-base-vigente":
    ROL_DA_257,
  "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado":
    ROL_DA_254,
  "254b-antes-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-ausente":
    ROL_DA_254,
  "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado":
    ROL_DA_258,
  "258b-antes-analise-por-categoria-filtra-pedidos-antes": ROL_DA_258,
  "260a-conferir-indices-banco-grande-aplicado": ROL_DA_260A,
  "260b-antes-indices-banco-grande-ausente": ROL_DA_260B,
  "261a-conferir-indices-banco-grande-fase2-aplicado": ROL_DA_261A,
  "261b-antes-indices-banco-grande-fase2-ausente": ROL_DA_261B,
  "262a-conferir-order-refunds-rls-initplan-aplicado": ROL_DA_262A,
  "262b-antes-order-refunds-rls-initplan-base-vigente": ROL_DA_262B,
  "263a-conferir-rpcs-paginadas-painel-escala-aplicado": ROL_DA_263,
  "263b-antes-rpcs-paginadas-painel-escala-base-vigente": ROL_DA_263,
  "264a-conferir-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-aplicado":
    ROL_DA_264,
  "264b-antes-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-base-vigente":
    ROL_DA_264,
  "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado": ROL_DA_265A,
  "265b-antes-desfazer-recebimento-de-caixa-fechado-base-vigente": ROL_DA_265B,
  "266a-conferir-a-desistencia-continua-visivel-aplicado": ROL_DA_266,
  "266b-antes-a-desistencia-continua-visivel-ausente": ROL_DA_266,
  "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado": ROL_DA_267A,
  "267b-antes-a-devolucao-aguenta-nao-ter-dono-base-vigente": ROL_DA_267B,
  "268a-conferir-a-loja-registra-a-devolucao-aplicado": ROL_DA_268A,
  "268b-antes-a-loja-registra-a-devolucao-base-vigente": ROL_DA_268B,
  "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado": ROL_DA_269,
  "269b-antes-o-aviso-do-pago-fora-do-prazo-base-vigente": ROL_DA_269,
  "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado": ROL_DA_270A,
  "270b-antes-a-loja-desfaz-o-registro-de-devolucao-ausente": ROL_DA_270B,
  "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado": ROL_DA_230,
  "230b-antes-o-estorno-concluido-avisa-a-cliente-base-vigente": ROL_DA_230,
  "232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado":
    ROL_DA_232A,
  "232b-antes-o-estorno-vinculado-fica-no-mes-da-saida-base-vigente": [
    ...ROL_DA_232A,
    "estornos vinculados que mudam de mes nesta loja",
  ],
  "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado": ROL_DA_231,
  "231b-antes-o-lucro-desconta-as-saidas-distintas-base-vigente": ROL_DA_231,
  "233a-conferir-o-pedido-de-visitante-tem-dois-codigos-por-dia-aplicado":
    ROL_DA_226,
  "233b-antes-o-pedido-de-visitante-tem-dois-codigos-por-dia-base-vigente":
    ROL_DA_226,
  "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado": ROL_DA_229,
  "229b-antes-o-prazo-de-troca-vale-o-da-compra-base-vigente": ROL_DA_229,
  "216a-conferir-o-caixa-de-ontem-aberto-nao-some-do-saldo-aplicado":
    ROL_DA_216,
  "216b-antes-o-caixa-de-ontem-aberto-nao-some-do-saldo-base-vigente":
    ROL_DA_216,
  "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado": ROL_DA_217,
  "217b-antes-a-loja-que-saiu-pausa-o-pedido-novo-base-vigente": ROL_DA_217,
  "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado":
    ROL_DA_218,
  "218b-antes-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-base-vigente":
    ROL_DA_218,
  "219a-conferir-a-despesa-nao-entra-no-caixa-fechado-aplicado": ROL_DA_219,
  "219b-antes-a-despesa-nao-entra-no-caixa-fechado-base-vigente": ROL_DA_219,
  "221a-conferir-o-codigo-do-pedido-vale-nos-dois-celulares-aplicado":
    ROL_DA_221,
  "221b-antes-o-codigo-do-pedido-vale-nos-dois-celulares-base-vigente":
    ROL_DA_221,
  "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado": ROL_DA_223,
  "223b-antes-a-resposta-nao-apaga-a-mais-nova-base-vigente": ROL_DA_223,
  "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado": ROL_DA_225,
  "225b-antes-o-comprovante-nao-gasta-a-cota-do-codigo-base-vigente":
    ROL_DA_225,
  "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado":
    ROL_DA_226,
  "226b-antes-cada-pedido-tem-um-codigo-por-dia-garantido-base-vigente":
    ROL_DA_226,
  "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado": ROL_DA_227,
  "227b-antes-a-devolucao-confere-o-que-a-pessoa-viu-base-vigente": ROL_DA_227,
  "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado": ROL_DA_228,
  "228b-antes-a-devolucao-por-fora-guarda-a-origem-base-vigente": ROL_DA_228,
  "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado":
    ROL_DA_215,
  "215b-antes-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-base-vigente":
    ROL_DA_215,
  "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado": ROL_DA_214,
  "214b-antes-o-frete-de-ida-so-volta-com-reembolso-base-vigente": ROL_DA_214,
  "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado":
    ROL_DA_213,
  "213b-antes-o-produto-todo-desligado-nao-volta-a-venda-base-vigente":
    ROL_DA_213,
  "212a-conferir-a-visitante-deixa-o-email-aplicado": ROL_DA_212,
  "212b-antes-a-visitante-deixa-o-email-ausente": ROL_DA_212,
  "211a-conferir-a-loja-nova-so-vende-o-que-confirmou-aplicado": ROL_DA_211A,
  "211b-antes-a-loja-nova-so-vende-o-que-confirmou-base-vigente": ROL_DA_211B,
  "210a-conferir-o-caixa-pertence-ao-dia-em-que-abriu-aplicado": ROL_DA_210,
  "210b-antes-o-caixa-pertence-ao-dia-em-que-abriu-base-vigente": ROL_DA_210,
  "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado":
    ROL_DA_209,
  "209b-antes-a-peca-da-variacao-desligada-espera-a-lojista-base-vigente":
    ROL_DA_209,
  "208a-conferir-a-loja-nova-confirma-entrega-e-pagamento-aplicado":
    ROL_DA_208A,
  "208b-antes-a-loja-nova-confirma-entrega-e-pagamento-base-vigente":
    ROL_DA_208B,
  "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado": ROL_DA_207,
  "207b-antes-a-ordem-dos-banners-numa-trava-so-base-vigente": ROL_DA_207,
  "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado":
    ROL_DA_206,
  "206b-antes-a-categoria-so-com-produto-excluido-pode-sair-base-vigente":
    ROL_DA_206,
  "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado":
    ROL_DA_205,
  "205b-antes-o-aviso-do-vale-troca-diz-que-a-loja-combina-base-vigente":
    ROL_DA_205,
  "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado":
    ROL_DA_201,
  "201b-antes-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-base-vigente":
    ROL_DA_201,
  "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado": ROL_DA_202A,
  "202b-antes-a-peca-que-volta-sem-tamanho-base-vigente": ROL_DA_202B,
  "203a-conferir-as-listas-dos-ajustes-nao-somem-entre-aparelhos-aplicado":
    ROL_DA_203A,
  "203b-antes-as-listas-dos-ajustes-nao-somem-entre-aparelhos-base-vigente":
    ROL_DA_203B,
  "200a-conferir-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-aplicado":
    ROL_DA_200A,
  "200b-antes-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-ausente":
    ROL_DA_200B,
  "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado": ROL_DA_199,
  "199b-antes-a-loja-ja-suspensa-tambem-pausa-base-vigente": ROL_DA_199,
  "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado": ROL_DA_198,
  "198b-antes-a-soma-das-categorias-fecha-no-centavo-base-vigente": ROL_DA_198,
  "197a-conferir-o-catalogo-chega-ao-vivo-aplicado": ROL_DA_197A,
  "197b-antes-o-catalogo-chega-ao-vivo-ausente": ROL_DA_197B,
  "196a-conferir-a-loja-pausa-o-pedido-novo-aplicado": ROL_DA_196A,
  "196b-antes-a-loja-pausa-o-pedido-novo-ausente": ROL_DA_196B,
  "195a-conferir-a-loja-guarda-o-dia-da-pausa-do-teste-aplicado": ROL_DA_195A,
  "195b-antes-a-loja-guarda-o-dia-da-pausa-do-teste-ausente": ROL_DA_195B,
  "194a-conferir-o-endereco-antigo-encaminha-aplicado": ROL_DA_194A,
  "194b-antes-o-endereco-antigo-encaminha-ausente": ROL_DA_194B,
  "193a-conferir-o-infinito-nao-entra-no-banco-aplicado": ROL_DA_193A,
  "193b-antes-o-infinito-nao-entra-no-banco-ausente": ROL_DA_193B,
  "193m-medir-infinitos-guardados": ROL_DA_193M,
  "192a-conferir-o-admin-copia-e-apaga-as-fotos-aplicado": ROL_DA_192A,
  "192b-antes-o-admin-copia-e-apaga-as-fotos-ausente": ROL_DA_192B,
  "188a-conferir-o-livro-de-registro-aplicado": ROL_DA_188A,
  "188b-antes-o-livro-de-registro-ausente": ROL_DA_188B,
  "191a-conferir-a-loja-nova-nasce-com-a-ficha-aplicado": ROL_DA_191A,
  "191b-antes-a-loja-nova-nasce-com-a-ficha-ausente": ROL_DA_191B,
  "190a-conferir-a-loja-grande-nao-trava-o-balcao-aplicado": ROL_DA_190A,
  "190b-antes-a-loja-grande-nao-trava-o-balcao-ausente": ROL_DA_190B,
  "187a-conferir-a-saude-da-reconciliacao-aplicado": ROL_DA_187A,
  "187b-antes-a-saude-da-reconciliacao-ausente": ROL_DA_187B,
  "186a-conferir-a-caderneta-confere-a-chave-sem-bcrypt-aplicado": ROL_DA_186A,
  "186b-antes-a-caderneta-confere-a-chave-sem-bcrypt-ausente": ROL_DA_186B,
  "184a-conferir-a-caderneta-fecha-para-o-service-role-aplicado": ROL_DA_184A,
  "184b-antes-a-caderneta-fecha-para-o-service-role-ausente": ROL_DA_184B,
  "183a-conferir-a-loja-muda-de-estado-so-pela-porta-aplicado": ROL_DA_183A,
  "183b-antes-a-loja-muda-de-estado-so-pela-porta-ausente": ROL_DA_183B,
  "182a-conferir-o-estado-de-vida-da-loja-aplicado": ROL_DA_182A,
  "182b-antes-o-estado-de-vida-da-loja-ausente": ROL_DA_182B,
  "181a-conferir-os-fornecedores-aplicado": ROL_DA_181A,
  "181b-antes-os-fornecedores-ausentes": ROL_DA_181B,
  "180a-conferir-o-cadastro-fiscal-aplicado": ROL_DA_180A,
  "180b-antes-o-cadastro-fiscal-ausente": ROL_DA_180B,
  "168a-conferir-o-crm-ignora-reembolso-integral-aplicado": ROL_DA_168,
  "168b-antes-o-crm-ignora-reembolso-integral-base-vigente": ROL_DA_168,
  "167a-antes-o-cupom-nao-repete-o-codigo-base-vigente": ROL_DA_167A,
  "167b-conferir-o-cupom-nao-repete-o-codigo-aplicado": ROL_DA_167B,
  "162a-conferir-o-pedido-guarda-o-nome-antigo-da-opcao-aplicado": ROL_DA_162,
  "162b-antes-o-pedido-guarda-o-nome-antigo-da-opcao-base-vigente": ROL_DA_162,
  "163a-conferir-chaves-de-frete-so-o-servidor-aplicado": ROL_DA_163,
  "163b-antes-chaves-de-frete-so-o-servidor-base-vigente": ROL_DA_163,
  "164a-conferir-o-relatorio-de-categorias-sem-produto-aplicado": ROL_DA_164,
  "164b-antes-o-relatorio-de-categorias-sem-produto-base-vigente": ROL_DA_164,
  "165a-conferir-o-nome-publico-da-vitrine-aplicado": ROL_DO_NOME_PUBLICO,
  "165b-antes-o-nome-publico-da-vitrine-base-vigente": ROL_DO_NOME_PUBLICO,
  "166a-conferir-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-aplicado":
    ROL_DA_166,
  "166b-antes-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-base-vigente":
    ROL_DA_166,
  "157a-conferir-a-devolucao-integral-nao-perde-o-centavo-do-cupom-aplicado":
    ROL_DA_157,
  "157b-antes-a-devolucao-integral-nao-perde-o-centavo-do-cupom-base-vigente":
    ROL_DA_157,
  "159a-conferir-cancelar-pedido-do-painel-confere-a-etapa-aplicado":
    ROL_DA_159,
  "159b-antes-cancelar-pedido-do-painel-confere-a-etapa-base-vigente":
    ROL_DA_159,
  "160a-conferir-o-cupom-que-nao-da-desconto-aplicado": ROL_DA_160,
  "160b-antes-o-cupom-que-nao-da-desconto-base-vigente": ROL_DA_160,
  "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado":
    ROL_DA_122,
  "161b-antes-o-custo-do-cancelamento-fica-no-mes-da-volta-base-vigente":
    ROL_DA_122,
  "158a-conferir-cancelar-retirada-pronta-aplicado": ROL_DA_158,
  "158b-antes-cancelar-retirada-pronta-base-vigente": ROL_DA_158,
  "156a-conferir-a-observacao-da-inspecao-so-a-loja-ve-aplicado": ROL_DA_156,
  "156b-antes-a-observacao-da-inspecao-so-a-loja-ve-base-vigente": ROL_DA_156,
  "154a-conferir-o-inicio-mostra-o-dinheiro-a-devolver-aplicado": ROL_DA_154,
  "154b-antes-o-inicio-mostra-o-dinheiro-a-devolver-base-vigente": ROL_DA_154,
  "155a-conferir-o-total-comprado-do-cliente-e-o-mesmo-no-crm-na-lista-e-na-ficha-aplicado":
    ROL_DA_155,
  "155b-antes-o-total-comprado-do-cliente-e-o-mesmo-no-crm-na-lista-e-na-ficha-base-vigente":
    ROL_DA_155,
  "151a-conferir-o-banner-tem-imagem-propria-no-computador-aplicado": [
    ...ROL_DA_151_BASE,
    "banners: desktop_image_url text opcional, sem default nem privilegio proprio",
  ],
  "151b-antes-o-banner-tem-imagem-propria-no-computador-ausente": [
    ...ROL_DA_151_BASE,
    "banners: desktop_image_url ainda ausente",
  ],
  "150c-conferir-a-loja-recebe-o-plano-por-porta-unica-aplicado": ROL_DA_150C,
  "150d-antes-a-loja-recebe-o-plano-por-porta-unica-ausente": ROL_DA_150D,
  "150a-conferir-o-pedido-guarda-quem-vai-receber-aplicado": ROL_DA_150,
  "150b-antes-o-pedido-guarda-quem-vai-receber-base-vigente": ROL_DA_150,
  "149a-conferir-o-cadastro-cria-o-perfil-em-toda-loja-aplicado":
    ROL_DA_149A_PERFIL,
  "149b-antes-o-cadastro-cria-o-perfil-em-toda-loja-ausente":
    ROL_DA_149B_PERFIL,
  "148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado":
    ROL_DA_148,
  "148b-antes-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-base-vigente":
    ROL_DA_148,
  "147a-conferir-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-aplicado":
    ROL_DA_147,
  "147b-antes-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-base-vigente":
    ROL_DA_147,
  "146a-conferir-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-aplicado":
    ROL_DA_146,
  "146b-antes-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-base-vigente":
    ROL_DA_146,
  "145a-conferir-o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-aplicado":
    ROL_DA_145,
  "145b-antes-o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-base-vigente":
    ROL_DA_145,
  "144a-conferir-o-item-que-nao-veio-pode-ser-devolvido-de-novo-aplicado":
    ROL_DA_144A,
  "144b-antes-o-item-que-nao-veio-pode-ser-devolvido-de-novo-base-vigente":
    ROL_DA_144B,
  "143a-conferir-repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-aplicado":
    ROL_DA_143A,
  "143b-antes-repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-ausente":
    ROL_DA_143B,
  "142a-conferir-o-crm-nao-duplica-o-comprador-com-e-sem-55-aplicado":
    ROL_DA_142,
  "142b-antes-o-crm-nao-duplica-o-comprador-com-e-sem-55-base-vigente":
    ROL_DA_142,
  "141a-conferir-o-grafico-do-financeiro-soma-so-as-contas-ativas-aplicado":
    ROL_DA_141,
  "141b-antes-o-grafico-do-financeiro-soma-so-as-contas-ativas-base-vigente":
    ROL_DA_141,
  "140a-conferir-as-listas-do-painel-nao-repetem-ninguem-aplicado": ROL_DA_140,
  "140b-antes-as-listas-do-painel-nao-repetem-ninguem-base-vigente": ROL_DA_140,
  "135a-conferir-o-ranking-de-lucro-desconta-a-devolucao-aplicado": ROL_DA_135,
  "135b-antes-o-ranking-de-lucro-desconta-a-devolucao-base-vigente": ROL_DA_135,
  "129b-antes-o-cancelamento-e-o-avanco-conferem-base-vigente": ROL_DA_129B,
  "128a-conferir-o-caixa-e-a-conta-recusam-valor-que-nao-e-numero-aplicado":
    ROL_DA_128,
  "128b-antes-o-caixa-e-a-conta-recusam-valor-que-nao-e-numero-base-vigente":
    ROL_DA_128,
  "127a-conferir-o-sino-do-pedido-vencido-fala-do-vencimento-aplicado":
    ROL_DA_127,
  "127b-antes-o-sino-do-pedido-vencido-fala-do-vencimento-base-vigente":
    ROL_DA_127,
  "126a-conferir-a-busca-de-devolucao-ignora-o-acento-aplicado": ROL_DA_126,
  "126b-antes-a-busca-de-devolucao-ignora-o-acento-base-vigente": ROL_DA_126,
  "125a-conferir-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-aplicado":
    ROL_DA_125,
  "125b-antes-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-base-vigente":
    ROL_DA_125,
  "124a-conferir-as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-aplicado":
    ROL_DA_124,
  "124b-antes-as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-base-vigente":
    ROL_DA_124,
  "123a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-aplicado":
    ROL_DA_123,
  "123b-antes-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-base-vigente":
    ROL_DA_123,
  "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado":
    ROL_DA_122,
  "122b-antes-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-base-vigente":
    ROL_DA_122,
  "121a-conferir-as-estrelas-do-produto-aparecem-na-vitrine-aplicado":
    ROL_DA_121A,
  "121b-antes-as-estrelas-do-produto-aparecem-na-vitrine-ausente": ROL_DA_121B,
  "120a-conferir-a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-aplicado":
    ROL_DA_120,
  "120b-antes-a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-base-vigente":
    ROL_DA_120,
  "119a-conferir-a-busca-por-palavras-e-o-estorno-fora-do-vencido-aplicado":
    ROL_DA_119,
  "119b-antes-a-busca-por-palavras-e-o-estorno-fora-do-vencido-base-vigente":
    ROL_DA_119,
  "118a-conferir-o-nome-do-perfil-tem-teto-no-banco-aplicado": ROL_DA_118A,
  "118b-antes-o-nome-do-perfil-tem-teto-no-banco-ausente": ROL_DA_118B,
  "117a-conferir-as-visitas-da-loja-contam-pelo-porteiro-aplicado": ROL_DA_117A,
  "117b-antes-as-visitas-da-loja-contam-pelo-porteiro-ausente": ROL_DA_117B,
  "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado":
    ROL_DA_116,
  "116b-antes-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-base-vigente":
    ROL_DA_116,
  "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado":
    ROL_DA_115,
  "115b-antes-o-desconto-do-cupom-e-arredondado-ao-centavo-base-vigente":
    ROL_DA_115,
  "114a-conferir-o-texto-da-avaliacao-tem-teto-no-banco-aplicado": ROL_DA_114A,
  "114b-antes-o-texto-da-avaliacao-tem-teto-no-banco-ausente": ROL_DA_114B,
  "113a-conferir-a-pergunta-nasce-com-a-data-de-agora-aplicado": ROL_DA_113A,
  "113b-antes-a-pergunta-nasce-com-a-data-de-agora-ausente": ROL_DA_113B,
  "112a-conferir-cada-conta-tem-no-maximo-10-aparelhos-com-aviso-aplicado":
    ROL_DA_112A,
  "112b-antes-cada-conta-tem-no-maximo-10-aparelhos-com-aviso-ausente":
    ROL_DA_112B,
  "111a-conferir-a-v23-recusa-o-pagamento-pelo-app-aplicado": ROL_DA_111,
  "111b-antes-a-v23-recusa-o-pagamento-pelo-app-base-vigente": ROL_DA_111,
  "110a-conferir-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-aplicado":
    ROL_DA_110,
  "110b-antes-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-base-vigente":
    ROL_DA_110,
  "109a-conferir-a-grade-antiga-nao-ressuscita-variacao-excluida-aplicado":
    ROL_DA_109,
  "109b-antes-a-grade-antiga-nao-ressuscita-variacao-excluida-base-vigente":
    ROL_DA_109,
  "108a-conferir-a-busca-de-devolucao-acha-o-numero-do-pedido-aplicado":
    ROL_DA_108,
  "108b-antes-a-busca-de-devolucao-acha-o-numero-do-pedido-base-vigente":
    ROL_DA_108,
  "107a-conferir-a-lista-de-recomendacoes-do-produto-tem-teto-aplicado":
    ROL_DA_107,
  "107b-antes-a-lista-de-recomendacoes-do-produto-tem-teto-base-vigente":
    ROL_DA_107,
  "106a-conferir-o-pedido-de-visitante-na-entrega-tem-freio-aplicado":
    ROL_DA_106,
  "106b-antes-o-pedido-de-visitante-na-entrega-tem-freio-base-vigente":
    ROL_DA_106,
  "104a-conferir-o-balcao-diz-inativo-para-a-variacao-desligada-aplicado":
    ROL_DA_104,
  "104b-antes-o-balcao-diz-inativo-para-a-variacao-desligada-base-vigente":
    ROL_DA_104,
  "103a-conferir-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-aplicado":
    ROL_DA_103,
  "103b-antes-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-base-vigente":
    ROL_DA_103,
  "101a-conferir-a-lista-de-clientes-nao-repete-ninguem-aplicado": ROL_DA_101,
  "101b-antes-a-lista-de-clientes-nao-repete-ninguem-base-vigente": ROL_DA_101,
  "102a-conferir-a-busca-do-crm-acha-o-numero-com-mais-55-aplicado": ROL_DA_102,
  "102b-antes-a-busca-do-crm-acha-o-numero-com-mais-55-base-vigente":
    ROL_DA_102,
  "98a-conferir-a-foto-da-devolucao-e-a-pergunta-tem-teto-aplicado": ROL_DA_98A,
  "98b-antes-a-foto-da-devolucao-e-a-pergunta-tem-teto-base-vigente":
    ROL_DA_98B,
  "100a-conferir-o-financeiro-descreve-a-venda-do-balcao-aplicado": ROL_DA_100,
  "100b-antes-o-financeiro-descreve-a-venda-do-balcao-base-vigente": ROL_DA_100,
  "97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado": ROL_DA_97,
  "97b-antes-o-lucro-do-inicio-conta-o-mes-inteiro-base-vigente": ROL_DA_97,
  "90a-conferir-busca-do-painel-por-codigo-aplicado": [
    "controle: funcoes de public visiveis a este papel",
    "get_admin_products_paged: corpo exato (md5)",
    "get_admin_products_paged: assinatura e atributos conhecidos",
    "get_admin_products_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  ],
  "90b-antes-busca-do-painel-por-codigo-base-vigente": [
    "controle: funcoes de public visiveis a este papel",
    "get_admin_products_paged: corpo exato (md5)",
    "get_admin_products_paged: assinatura e atributos conhecidos",
    "get_admin_products_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon",
  ],
  "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado": [
    "controle: funcoes de public visiveis a este papel",
    "fin_dre: corpo exato (md5)",
    "fin_dre: assinatura e atributos conhecidos",
    "fin_dre: EXECUTE authenticated, sem PUBLIC ou anon",
  ],
  "87b-antes-resultado-mostra-tarifa-juro-e-quebra-como-despesa-base-vigente": [
    "controle: funcoes de public visiveis a este papel",
    "fin_dre: corpo exato (md5)",
    "fin_dre: assinatura e atributos conhecidos",
    "fin_dre: EXECUTE authenticated, sem PUBLIC ou anon",
  ],
  "89a-conferir-o-pedido-pelo-app-exige-conta-aplicado": ROL_DA_89,
  "89b-antes-o-pedido-pelo-app-exige-conta-base-vigente": ROL_DA_89,
  "91a-conferir-o-preco-do-produto-deixa-historico-aplicado": ROL_DA_91A,
  "92a-conferir-a-busca-de-pedido-pelo-numero-aplicado": ROL_DA_92,
  "92b-antes-a-busca-de-pedido-pelo-numero-base-vigente": ROL_DA_92,
  "91b-antes-o-preco-do-produto-deixa-historico-ausente": ROL_DA_91B,
  "95a-conferir-o-frete-tem-limite-de-cotacoes-aplicado": ROL_DA_95A,
  "95b-antes-o-frete-tem-limite-de-cotacoes-ausente": ROL_DA_95B,
  "96a-conferir-o-estoque-que-volta-tranca-na-mesma-ordem-aplicado": ROL_DA_96A,
  "96b-antes-o-estoque-que-volta-tranca-na-mesma-ordem-base-vigente":
    ROL_DA_96B,
  "88a-conferir-so-o-dono-define-cargo-aplicado": ROL_DA_88A,
  "88b-antes-so-o-dono-define-cargo-ausente": ROL_DA_88B,
  "86a-conferir-ex-admin-no-resto-do-painel-aplicado": ROL_DA_86A,
  "86b-antes-ex-admin-no-resto-do-painel-base-vigente": ROL_DA_86B,
  "85a-conferir-aviso-de-cancelados-antigos-aplicado": ROL_DA_85,
  "85b-antes-aviso-de-cancelados-antigos-base-vigente": ROL_DA_85,
  "83a-conferir-caixa-so-na-conta-da-loja-aplicado": [
    "controle: funcoes de public visiveis a este papel",
    "fin_caixa_abrir: corpo exato (md5)",
    "fin_caixa_abrir: assinatura e atributos conhecidos",
    "fin_caixa_abrir: EXECUTE authenticated, sem PUBLIC ou anon",
  ],
  "83b-antes-caixa-so-na-conta-da-loja-base-vigente": [
    "controle: funcoes de public visiveis a este papel",
    "fin_caixa_abrir: corpo exato (md5)",
    "fin_caixa_abrir: assinatura e atributos conhecidos",
    "fin_caixa_abrir: EXECUTE authenticated, sem PUBLIC ou anon",
  ],
  "68a-conferir-avanco-status-esperado-aplicado": [
    "avancar_status_do_pedido: unica assinatura conhecida",
    "avancar_status_do_pedido: corpo exato (md5)",
    "avancar_status_do_pedido: atributos conhecidos",
    "avancar_status_do_pedido: EXECUTE somente authenticated",
  ],
  "68b-antes-avanco-status-esperado": [
    "controle: catalogo de funcoes public visivel",
    "avancar_status_do_pedido: nenhuma assinatura existente",
    "marketplace_orders.id: uuid",
    "dependencias: admin atual e rotina de status presentes",
  ],
  "67a-conferir-reembolso-manual-reserva-aplicado": ROL_DA_67,
  "67b-antes-reembolso-manual-reserva": ROL_DA_67,
  "63a-conferir-forma-do-icone-aplicado": ROL_DA_63A,
  "63b-antes-forma-do-icone-ausente": ROL_DA_63B,
  "84a-conferir-produto-com-grade-aplicado": ROL_DA_84A,
  "84b-antes-produto-com-grade-ausente": ROL_DA_84B,
  "81a-conferir-compra-online-trava-preco-e-chave-aplicado": ROL_DA_81,
  "81b-antes-compra-online-trava-preco-e-chave-base-vigente": ROL_DA_81B,
  "80a-conferir-pedido-entregue-na-reconciliacao-aplicado": ROL_DA_80,
  "80b-antes-pedido-entregue-na-reconciliacao-base-vigente": ROL_DA_80,
  "61a-conferir-icones-das-categorias-aplicado": ROL_DA_61A,
  "61b-antes-icones-das-categorias": ROL_DA_61B,
  "62a-conferir-mototaxi-aplicado": [
    "controle: catalogo publico visivel",
    "config_mototaxi: colunas e restricoes",
    "config_mototaxi: RLS admin atual e ACL",
    "salvar_config_mototaxi: corpo exato e atributos",
    "salvar_config_mototaxi: ACL restrita",
    "contato privado: fora da configuracao publica",
  ],
  "62b-antes-mototaxi-ausente": [
    "controle: catalogo publico visivel",
    "mototaxi: tabela e RPC ausentes",
    "contato privado: fora da configuracao publica",
  ],
  "82a-conferir-ex-admin-sem-acesso-nas-demais-tabelas": [
    "controle: catalogo publico visivel",
    "portas do admin atual: corpos e seguranca",
    "tabelas do lote: RLS ligada e sem FORCE",
    "politica: public.coupons / coupons_admin_insert_policy",
    "politica: public.coupons / coupons_admin_update_policy",
    "politica: public.coupons / coupons_admin_delete_policy",
    "politica: public.coupons / coupons_select_policy",
    "politica: public.otp_verifications / Admins full access on otp_verifications",
    "politica: storage.objects / devolucoes_dono_ou_admin_select_policy",
    "politica: public.produtos / produtos_admin_insert_policy",
    "politica: public.produtos / produtos_admin_update_policy",
    "politica: public.produtos / produtos_admin_delete_policy",
    "politica: public.product_variants / product_variants_admin_insert_policy",
    "politica: public.product_variants / product_variants_admin_update_policy",
    "politica: public.product_variants / product_variants_admin_delete_policy",
    "politica: public.produtos / produtos_select_policy",
    "politica: storage.objects / Admin Insert Access (products)",
    "politica: storage.objects / Admin Update Access (products)",
    "politica: storage.objects / Admin Delete Access (products)",
    "politica: storage.objects / Admin Insert Access (banners)",
    "politica: storage.objects / Admin Update Access (banners)",
    "politica: storage.objects / Admin Delete Access (banners)",
    "politica: storage.objects / branding_a2_admin_insert",
    "politica: public.answers / answers_admin_insert_policy",
    "politica: public.answers / answers_admin_update_policy",
    "politica: public.answers / answers_admin_delete_policy",
    "politica: public.reviews / reviews_admin_update_policy",
    "politica: public.reviews / reviews_admin_delete_policy",
    "politica: public.questions / questions_admin_update_policy",
    "politica: public.questions / questions_admin_delete_policy",
    "politica: public.reviews / reviews_select_policy",
    "view: public.vw_produtos_admin",
    "RPC: public.answer_question_atomic(uuid,text)",
    "RPC: public.answer_question_atomic(uuid,text,uuid)",
    "RPC: public.reply_review_atomic(uuid,text)",
    "RPC: public.reply_review_atomic(uuid,text,uuid)",
  ],
  "82b-antes-ex-admin-nas-demais-tabelas": [
    "controle: catalogo publico visivel",
    "portas do admin atual: corpos e seguranca",
    "tabelas do lote: RLS ligada e sem FORCE",
    "politica: public.coupons / coupons_admin_insert_policy",
    "politica: public.coupons / coupons_admin_update_policy",
    "politica: public.coupons / coupons_admin_delete_policy",
    "politica: public.coupons / coupons_select_policy",
    "politica: public.otp_verifications / Admins full access on otp_verifications",
    "politica: storage.objects / devolucoes_dono_ou_admin_select_policy",
    "politica: public.produtos / produtos_admin_insert_policy",
    "politica: public.produtos / produtos_admin_update_policy",
    "politica: public.produtos / produtos_admin_delete_policy",
    "politica: public.product_variants / product_variants_admin_insert_policy",
    "politica: public.product_variants / product_variants_admin_update_policy",
    "politica: public.product_variants / product_variants_admin_delete_policy",
    "politica: public.produtos / produtos_select_policy",
    "politica: storage.objects / Admin Insert Access (products)",
    "politica: storage.objects / Admin Update Access (products)",
    "politica: storage.objects / Admin Delete Access (products)",
    "politica: storage.objects / Admin Insert Access (banners)",
    "politica: storage.objects / Admin Update Access (banners)",
    "politica: storage.objects / Admin Delete Access (banners)",
    "politica: storage.objects / branding_a2_admin_insert",
    "politica: public.answers / answers_admin_insert_policy",
    "politica: public.answers / answers_admin_update_policy",
    "politica: public.answers / answers_admin_delete_policy",
    "politica: public.reviews / reviews_admin_update_policy",
    "politica: public.reviews / reviews_admin_delete_policy",
    "politica: public.questions / questions_admin_update_policy",
    "politica: public.questions / questions_admin_delete_policy",
    "politica: public.reviews / reviews_select_policy",
    "view: public.vw_produtos_admin",
    "RPC: public.answer_question_atomic(uuid,text)",
    "RPC: public.answer_question_atomic(uuid,text,uuid)",
    "RPC: public.reply_review_atomic(uuid,text)",
    "RPC: public.reply_review_atomic(uuid,text,uuid)",
  ],
  "64a-conferir-politicas-de-perfil-e-endereco-aplicado": ROL_DA_64A,
  "64b-antes-politicas-de-perfil-e-endereco-is-admin": ROL_DA_64B,
  "65a-conferir-codigo-do-convidado-trava-a-linha-aplicado": ROL_DA_65A,
  "65b-antes-codigo-do-convidado-corpo-da-1217": ROL_DA_65B,
  "66a-conferir-rastreio-do-convidado-sem-nota-aplicado": ROL_DA_66A,
  "66b-antes-rastreio-do-convidado-corpo-da-1341": ROL_DA_66B,
  "74a-conferir-codigo-de-barras-entre-tabelas-aplicado": ROL_DA_74A,
  "74b-antes-codigo-de-barras-entre-tabelas-ausente": [
    ROL_DA_74A[0],
    ROL_DA_74A[1],
    "gatilhos de codigo de barras: funcoes e gatilhos ausentes",
  ],
  "60a-conferir-estilo-card-frete-aplicado": ROL_DA_60,
  "60b-antes-estilo-card-frete-base-vigente": ROL_DA_60,
  "57a-conferir-pagamento-adiantado-e-estorno-aplicado": ROL_DA_57,
  "57b-antes-pagamento-adiantado-e-estorno-base-vigente": ROL_DA_57,
  "9a-conferir-60-a-66-aplicado": ROL_DA_9A,
  "8e-conferir-92-a-202-aplicado": ROL_DA_8E,
  "8k-subtotal-divergente-ou-vazia-provada": ROL_DA_8K,
  "10a-conferir-cupons-desligados-aplicado": ROL_DA_10A,
  "10b-antes-cupons-desligados-gatilho-e-corpo": ROL_DA_10B,
  "11a-conferir-anular-venda-presencial-aplicado": ROL_DA_11A,
  "11b-antes-anular-venda-presencial-funcao-ausente": ROL_DA_11B,
  "12a-conferir-cupom-preso-aplicado": ROL_DA_12A,
  "12b-antes-cupom-preso-funcoes-ausentes": ROL_DA_12B,
  "14a-conferir-contador-duplicado-apagado": ROL_DA_14A,
  "14b-antes-contador-duplicado-coluna-presente-e-zerada": ROL_DA_14B,
  "15a-conferir-cupons-do-checkout-aplicado": ROL_DA_15A,
  "15b-antes-cupons-do-checkout-pecas-ausentes": ROL_DA_15B,
  "16a-conferir-pix-anulado-aplicado": ROL_DA_16A,
  "16b-antes-pix-anulado-foto-ausente": ROL_DA_16B,
  "17a-conferir-estoque-do-painel-aplicado": ROL_DA_17A,
  "17b-antes-estoque-do-painel-corpos-vigentes": ROL_DA_17B,
  "19a-conferir-politica-devolucao-aplicado": ROL_DA_19A,
  "19b-antes-politica-devolucao-grant-de-tabela": ROL_DA_19B,
  "20a-conferir-fotos-da-devolucao-aplicado": ROL_DA_20A,
  "20b-antes-fotos-da-devolucao-sem-delete": ROL_DA_20B,
  "21a-conferir-teto-de-email-aplicado": ROL_DA_21A,
  "21b-antes-teto-de-email-corpos-vigentes": ROL_DA_21B,
  "22a-conferir-portas-do-banco-aplicado": ROL_DA_22A,
  "22b-antes-portas-do-banco-estado-vigente": ROL_DA_22B,
  "23a-conferir-consulta-antiga-de-pedido-fechada": ROL_DA_23A,
  "23b-antes-consulta-antiga-de-pedido-aberta": ROL_DA_23B,
  "24a-conferir-avaliacoes-fechadas-ao-visitante": ROL_DA_24A,
  "24b-antes-avaliacoes-abertas-ao-visitante": ROL_DA_24B,
  "25a-conferir-media-de-avaliacoes-so-admin": ROL_DA_25A,
  "25b-antes-media-de-avaliacoes-sem-guarda": ROL_DA_25B,
  "26a-conferir-voto-util-so-em-avaliacao-publica": ROL_DA_26A,
  "26b-antes-voto-util-sem-guarda-de-status": ROL_DA_26B,
  "27a-conferir-avaliacao-nasce-sem-resposta-da-loja": ROL_DA_27A,
  "27b-antes-avaliacao-aceita-resposta-forjada": ROL_DA_27B,
  "30a-conferir-numeros-do-painel-aplicado": ROL_DA_30A,
  "30b-antes-numeros-do-painel-corpos-vigentes": ROL_DA_30B,
  "33a-conferir-grade-do-crm-aplicado": ROL_DA_33A,
  "33b-antes-grade-do-crm-corpo-vigente": ROL_DA_33B,
  "31a-conferir-endereco-da-compra-fica-no-pedido": ROL_DA_31A,
  "31b-antes-endereco-da-compra-so-no-ponteiro": ROL_DA_31B,
  "28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro": ROL_DA_28A,
  "28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao": ROL_DA_28B,
  "29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes": ROL_DA_29A,
  "29b-antes-reemissao-do-reembolso-base-conhecida": ROL_DA_29B,
  "32a-conferir-busca-de-clientes-aplicado": ROL_DA_32A,
  "32b-antes-busca-de-clientes-corpos-vigentes": ROL_DA_32B,
  "34a-conferir-sino-da-retirada-aplicado": ROL_DA_34A,
  "34b-antes-sino-da-retirada-corpo-vigente": ROL_DA_34B,
  "35a-conferir-lucro-so-com-custo-aplicado": ROL_DA_35A,
  "35b-antes-lucro-so-com-custo-corpo-vigente": ROL_DA_35B,
  "36a-conferir-venda-repetida-do-balcao-aplicado": ROL_DA_36A,
  "36b-antes-venda-repetida-do-balcao-corpo-vigente": ROL_DA_36B,
  "37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado": ROL_DA_37A,
  "37b-antes-compra-de-zero-reais-nao-se-paga-pelo-app-corpo-vigente":
    ROL_DA_37B,
  "38a-conferir-gestao-de-categorias-aplicado": ROL_DA_38A,
  "38b-antes-gestao-de-categorias-funcoes-ausentes": ROL_DA_38B,
  "39a-conferir-pedidos-de-privacidade-aplicado": ROL_DA_39A,
  "39b-antes-pedidos-de-privacidade-objetos-ausentes": ROL_DA_39B,
  "40a-conferir-identidade-legal-da-loja-aplicado": ROL_DA_40A,
  "40b-antes-identidade-legal-da-loja-base-vigente": ROL_DA_40B,
  "41a-conferir-pergunta-respondida-avisa-a-cliente-aplicado": ROL_DA_41A,
  "41b-antes-pergunta-respondida-corpos-vigentes": ROL_DA_41B,
  "43a-conferir-reembolso-em-duvida-aplicado": ROL_DA_43A,
  "43b-antes-reembolso-em-duvida-base-vigente": ROL_DA_43B,
  "45a-conferir-custo-do-dia-aplicado": ROL_DA_45A,
  "45b-antes-custo-do-dia-base-vigente": ROL_DA_45B,
  "46a-conferir-desfazer-recebimento-aplicado": ROL_DA_46A,
  "46b-antes-desfazer-recebimento-base-vigente": ROL_DA_46B,
  "47a-conferir-a-loja-escolhe-como-entrega-aplicado": ROL_DA_47A,
  "47b-antes-a-loja-escolhe-como-entrega-base-vigente": ROL_DA_47B,
  "48a-conferir-lucro-com-desconto-aplicado": ROL_DA_48A,
  "48b-antes-lucro-com-desconto-base-vigente": ROL_DA_48B,
  "49a-conferir-lancamento-idempotente-aplicado": ROL_DA_49A,
  "49b-antes-lancamento-idempotente-base-vigente": ROL_DA_49B,
  "50a-conferir-nota-interna-do-pedido-aplicado": ROL_DA_50A,
  "50b-antes-nota-interna-do-pedido-base-vigente": ROL_DA_50B,
  "51a-conferir-notes-do-pedido-fechada-aplicado": ROL_DA_51A,
  "51b-antes-notes-do-pedido-base-vigente": ROL_DA_51B,
  "52a-conferir-motivo-do-balcao-privado-aplicado": ROL_DA_52A,
  "52b-antes-motivo-do-balcao-base-vigente": ROL_DA_52B,
  "53a-conferir-faturamento-potencial-aplicado": ROL_DA_53A,
  "53b-antes-faturamento-potencial-base-vigente": ROL_DA_53B,
  "54a-conferir-lucro-do-estoque-aplicado": ROL_DA_54A,
  "54b-antes-lucro-do-estoque-base-vigente": ROL_DA_54B,
  "55a-conferir-intencao-do-caixa-aplicado": ROL_DA_55A,
  "55b-antes-intencao-do-caixa-base-vigente": ROL_DA_55B,
  "56a-conferir-motivo-da-recusa-do-cartao-aplicado": ROL_DA_56A,
  "56b-antes-motivo-da-recusa-do-cartao-base-vigente": ROL_DA_56B,
  "58a-conferir-total-do-balcao-aplicado": ROL_DA_58A,
  "58b-antes-total-do-balcao-base-vigente": ROL_DA_58B,
  "59a-conferir-online-sem-forma-aplicado": ROL_DA_59A,
  "59b-antes-online-sem-forma-base-vigente": ROL_DA_59B,
};
const COLUNAS_DO_ROL = ["esperado", "item", "ok", "vivo"];

/** A ESTRUTURA da resposta de uma consulta de rol fechado: devolve null quando é
 * exatamente o rol (todas as linhas objetos com EXATAMENTE as colunas
 * item/esperado/vivo/ok, cada item do rol uma vez, nenhum desconhecido), ou o
 * texto do que está errado. NÃO olha o valor de `ok` (isso é o resultado). */
function estruturaDoRolFechado(linhas, rol) {
  if (!Array.isArray(linhas) || linhas.length === 0) return "devolveu 0 linhas";
  for (const linha of linhas) {
    const ehObjeto =
      linha && typeof linha === "object" && !Array.isArray(linha);
    if (
      !ehObjeto ||
      JSON.stringify(Object.keys(linha).sort()) !==
        JSON.stringify(COLUNAS_DO_ROL)
    ) {
      return `devolveu uma linha sem exatamente as colunas item/esperado/vivo/ok: ${JSON.stringify(linha)?.slice(0, 200)}`;
    }
  }
  const contagem = new Map();
  for (const linha of linhas) {
    contagem.set(linha.item, (contagem.get(linha.item) ?? 0) + 1);
  }
  const duplicados = [...contagem].filter(([, n]) => n > 1).map(([i]) => i);
  const desconhecidos = [...contagem.keys()].filter((i) => !rol.includes(i));
  const faltando = rol.filter((i) => !contagem.has(i));
  if (duplicados.length || desconhecidos.length || faltando.length) {
    const partes = [];
    if (faltando.length)
      partes.push(`faltam ${faltando.length}: ${faltando.join("; ")}`);
    if (duplicados.length) partes.push(`repetidos: ${duplicados.join("; ")}`);
    if (desconhecidos.length)
      partes.push(`desconhecidos: ${desconhecidos.join("; ")}`);
    return `não devolveu EXATAMENTE o rol de ${rol.length} itens (${partes.join(" | ")})`;
  }
  return null;
}

/** Confere as linhas de uma consulta de rol fechado. Lança se: alguma linha não é
 * um objeto com EXATAMENTE as colunas item/esperado/vivo/ok; falta item, sobra item
 * ou algum item aparece mais de uma vez; ou qualquer `ok` não é o booleano `true`. */
function conferirRolFechado({ faixa, nomeConsulta, linhas, rol }) {
  const prefixo = `pré-checagem do ledger ${faixa} falhou: ${nomeConsulta}`;
  const estrutura = estruturaDoRolFechado(linhas, rol);
  if (estrutura) throw new Error(`${prefixo} ${estrutura}`);
  const reprovadas = linhas.filter((l) => l.ok !== true);
  if (reprovadas.length === 0) return;
  const l = reprovadas[0];
  throw new Error(
    `${prefixo} tem "${l.item}" com ok=${JSON.stringify(l.ok)} (esperado ${JSON.stringify(l.esperado)}, vivo ${JSON.stringify(l.vivo)})${reprovadas.length > 1 ? ` e mais ${reprovadas.length - 1} reprovada(s)` : ""}`,
  );
}

// ---------------------------------------------------------------------------
// A forma do ledger da faixa 60-66 (D2): NÃO é da 9a (que só olha objetos e dá a
// mesma resposta antes e depois do backfill) — é lida AQUI, antes de gravar e de
// novo depois.
// ---------------------------------------------------------------------------
const LEDGER_60_66_PISO = "20261150000000";
const LEDGER_60_66_TETO = "20261167000000";
const LEDGER_60_66_PRIMEIRA = "20261160000000";
const MENSAGEM_LEDGER_60_66_JA_REGISTRADO =
  "ledger 60-66 já registrado: nada a gravar (as 7 versões 20261160..20261166 já estão no ledger com os nomes certos; NENHUMA escrita foi feita e nada foi reaplicado)";

/** O ledger já tem as 7, com os nomes certos: estado EXPLÍCITO, não prova
 * negativa. `main` o imprime e termina com saída 0, sem escrever. */
class LedgerJaRegistrado extends Error {
  constructor(faixa) {
    super(MENSAGEM_LEDGER_60_66_JA_REGISTRADO);
    this.name = "LedgerJaRegistrado";
    this.faixa = faixa;
  }
}

/** Lê do INSERT fixo (já conferido por hash) as linhas (version, name) que ele
 * grava. */
function versoesDoInsert(sql) {
  return [...String(sql).matchAll(/\('(\d{14})', '([a-z0-9_]+)'\)/g)].map(
    (m) => ({ version: m[1], name: m[2] }),
  );
}

/**
 * Classifica a leitura do ledger entre 20261150 e 20261167999999:
 *   LACUNA          150 e 167 presentes e NENHUMA versão em 160..166 → pode gravar;
 *   JA_REGISTRADO   as 7 com os nomes certos, nem uma a mais na faixa → nada a gravar;
 *   PARCIAL         algumas das 7 (ou versão a mais/nome trocado) → PARAR;
 *   FORMA_INESPERADA  zero da faixa mas 150 ou 167 ausentes → PARAR.
 * `ladoDeFora` descreve o que ficou fora do esperado, para a mensagem.
 */
function classificarLedgerDa60a66(linhas, esperadas) {
  if (!Array.isArray(linhas)) {
    return {
      estado: "FORMA_INESPERADA",
      detalhe: "leitura do ledger em formato inesperado",
    };
  }
  // FORMATO de TODAS as linhas, ANTES de classificar (desconhecido não é
  // sucesso): uma linha fora do formato não pode ser filtrada em silêncio — as
  // âncoras 150/167 mais uma linha inválida virariam LACUNA e autorizariam a
  // escrita. Cada linha: objeto com EXATAMENTE as colunas version e name,
  // version string de 14 dígitos, name string não vazia.
  for (const [i, l] of linhas.entries()) {
    const chaves =
      l && typeof l === "object" && !Array.isArray(l)
        ? Object.keys(l).sort()
        : null;
    const formaOk =
      chaves !== null &&
      chaves.length === 2 &&
      chaves[0] === "name" &&
      chaves[1] === "version" &&
      typeof l.version === "string" &&
      /^\d{14}$/.test(l.version) &&
      typeof l.name === "string" &&
      l.name.length > 0;
    if (!formaOk) {
      return {
        estado: "FORMA_INESPERADA",
        detalhe: `linha ${i + 1} da leitura do ledger fora do formato (esperava { version: 14 dígitos, name: texto não vazio }, leu ${JSON.stringify(l)})`,
      };
    }
  }
  const tem150 = linhas.some((l) => l && l.version === LEDGER_60_66_PISO);
  const tem167 = linhas.some((l) => l && l.version === LEDGER_60_66_TETO);
  const dentro = linhas.filter(
    (l) =>
      l &&
      typeof l.version === "string" &&
      l.version >= LEDGER_60_66_PRIMEIRA &&
      l.version < LEDGER_60_66_TETO,
  );
  if (dentro.length === 0) {
    if (tem150 && tem167)
      return { estado: "LACUNA", detalhe: "registrado: 0 de 7" };
    const ausentes = [];
    if (!tem150) ausentes.push(LEDGER_60_66_PISO);
    if (!tem167) ausentes.push(LEDGER_60_66_TETO);
    return {
      estado: "FORMA_INESPERADA",
      detalhe: `nenhuma das 7 registrada, mas ${ausentes.join(" e ")} ausente(s) do ledger: não é a forma da CAF`,
    };
  }
  const problemas = [];
  const porVersao = new Map();
  for (const l of dentro) {
    porVersao.set(l.version, [...(porVersao.get(l.version) ?? []), l.name]);
  }
  for (const e of esperadas) {
    const nomes = porVersao.get(e.version);
    if (!nomes) problemas.push(`falta ${e.version}`);
    else if (nomes.length !== 1 || nomes[0] !== e.name)
      problemas.push(
        `${e.version} com nome divergente (esperado "${e.name}", leu ${JSON.stringify(nomes)})`,
      );
  }
  const conhecidas = new Set(esperadas.map((e) => e.version));
  for (const v of porVersao.keys()) {
    if (!conhecidas.has(v)) problemas.push(`versão a mais na faixa: ${v}`);
  }
  if (problemas.length === 0) {
    return {
      estado: "JA_REGISTRADO",
      detalhe: "registrado: 7 de 7",
      guardasPresentes: tem150 && tem167,
    };
  }
  const registradas = esperadas.filter((e) => porVersao.has(e.version)).length;
  return {
    estado: "PARCIAL",
    detalhe: `registrado: ${registradas} de ${esperadas.length} (${problemas.join("; ")})`,
  };
}

/** Uma leitura do ledger entre 20261150 e 20261167999999 (só leitura). */
async function lerLedgerDa60a66({ ref, token }) {
  const query = `SELECT version, name FROM supabase_migrations.schema_migrations WHERE version BETWEEN '${LEDGER_60_66_PISO}' AND '20261167999999' ORDER BY version;`;
  const corpo = await chamarLeitura({ ref, token, query });
  return extrairLinhas(corpo);
}

/**
 * A ÚNICA escrita deste script, UMA tentativa só (sem retry automático). Se ela
 * falhar por timeout, rede, HTTP 5xx, 4xx diferente de 401/403 ou corpo
 * inesperado, o INSERT PODE ter sido gravado — o resultado é DESCONHECIDO. Na
 * faixa 60-66 roda UMA leitura de reconciliação (a mesma leitura prévia) e a
 * mensagem diz REGISTRADO / NÃO REGISTRADO / PARCIAL; nas outras, manda
 * reconciliar por leitura. Em qualquer caso lança com "ESTADO DESCONHECIDO" e o
 * `main` sai 1. 401/403 não é desconhecido: o acesso foi recusado antes de
 * qualquer escrita, e o `main` PARA com o bloqueio concreto.
 */
async function gravarUmaVez({ ref, token, faixa, query, esperadas }) {
  try {
    await chamarEscrita({ ref, token, query });
  } catch (erro) {
    if (erro && (erro.status === 401 || erro.status === 403)) throw erro;
    let reconciliacao;
    if (faixa === FAIXA_LEDGER_SO_DA_CAF) {
      try {
        const c = classificarLedgerDa60a66(
          await lerLedgerDa60a66({ ref, token }),
          esperadas,
        );
        reconciliacao =
          {
            LACUNA: "NÃO REGISTRADO (0 de 7)",
            JA_REGISTRADO: "REGISTRADO (7 de 7)",
          }[c.estado] ?? `PARCIAL / forma inesperada (${c.detalhe})`;
      } catch (erroDeLeitura) {
        reconciliacao = `a leitura de reconciliação TAMBÉM falhou (${erroDeLeitura?.message ?? erroDeLeitura}): estado do registro não determinado`;
      }
    }
    const consultaDaFaixa = (CONSULTAS_DA_PRE_CHECAGEM_DO_LEDGER[faixa] ??
      [])[0];
    const novo = new Error(
      `ESTADO DESCONHECIDO: a escrita do ledger ${faixa} falhou (${erro?.message ?? erro}) e NÃO foi repetida — o INSERT pode ter sido gravado ou não.${reconciliacao ? ` Leitura de reconciliação: ${reconciliacao}.` : ""} Antes de qualquer nova tentativa, reconcilie POR LEITURA (consulta ${consultaDaFaixa} e supabase_migrations.schema_migrations; workflow conferir-banco-da-loja com gravar_ledger = nao). Só tente gravar de novo se a leitura mostrar que o registro NÃO está lá.`,
    );
    novo.estadoDesconhecido = true;
    throw novo;
  }
}

/**
 * SHA-256 dos dois arquivos de ledger, fixado na última revisão (rodada 3,
 * 26/09/2026). Por que fixar aqui, e não confiar só em `contarStatements`:
 * o INSERT do ledger é o ÚNICO caminho de escrita deste script, e vai para
 * o endpoint SEM papel restrito (`chamarEscrita`) — a barreira do papel
 * `supabase_read_only_user` não existe nesse caminho. Se o contador tiver
 * um bug residual (a rodada 3 já achou 8 casos adversariais: P1-P8), a
 * única coisa entre um arquivo corrompido/alterado e uma escrita de
 * verdade seria a contagem de statements. O hash é uma segunda checagem,
 * independente da contagem: qualquer edição — maliciosa ou um erro de
 * encoding/quebra de linha — muda o hash, e o script recusa ANTES de olhar
 * o conteúdo. Editar o ledger de propósito exige atualizar o hash aqui
 * também — a mesma fricção de dois lugares que `scripts/db-apply.cjs` e
 * `0b-conferir-corpos-vivos.sql` já usam para os corpos de função (lá,
 * md5 do corpo vivo contra o valor no rollback; aqui, sha256 do arquivo
 * inteiro). Escolhido em vez de hardcodar o INSERT dentro do script: o
 * `.sql` continua sendo a ÚNICA fonte (diff revisável no PR); duplicar o
 * texto em dois lugares (arquivo + string no script) só criaria um jeito
 * novo de os dois divergirem sem ninguém perceber.
 */
const SHA256_DO_LEDGER = {
  "72-74": "f25b2d23064bd7639c4c65e19ae85021ec0bb2e53a65d16ffbada9c755d0dbef",
  "75-78": "aa0d443015102f3fba7f326cbcd40f36f3cba9426800e3fb2787e6697062600f",
  "79-82": "505f62dd9be2da3e9af9607b700ee30c681ce5afe339fe61bcfe8b44db86a0bf",
  83: "e30d8ee7c2a1bb94ef90540e9341bd799c0d421585e4813f8fc88914934d79ae",
  "92-202": "ad494d1358fd13ac49119f2fcfd9823b430ee79042810e67fa7a1f59b66a0ff0",
  "60-66": "616290407aa9abcb8b0f300efcdddb2a5af2e7775bdcefa422232b7a35ed58aa",
};

function conferirHashDoLedger(faixa, conteudo) {
  const hash = crypto
    .createHash("sha256")
    .update(conteudo, "utf8")
    .digest("hex");
  const esperado = SHA256_DO_LEDGER[faixa];
  // eslint-disable-next-line security/detect-possible-timing-attacks -- não há segredo nem atacante remoto aqui: os dois hashes vêm de conteúdo LOCAL (o arquivo .sql no disco e a constante no código-fonte), no mesmo processo de vida curta do CI. Mesma classe de justificativa de scripts/rotate-db-password.cjs.
  if (hash !== esperado) {
    throw new Error(
      `ledger-${faixa}.sql não bate com o hash pinado (esperado ${esperado}, achou ${hash}) — se a edição foi de propósito, atualize SHA256_DO_LEDGER em conferir-banco.cjs`,
    );
  }
}

/** A leitura pós-gravação (achado desta tarefa: a faixa nova amplia o que já
 * estava no ledger, então a leitura de conferência amplia junto — sempre
 * mostrando desde 72, nunca só a faixa recém-gravada isolada). A faixa 60-66 tem
 * o PRÓPRIO intervalo (20261150..20261167999999): ler "desde 72" não serve a ela,
 * e a leitura dela é CONFERIDA (`classificarLedgerDa60a66`), não só impressa. */
const VERIFICACAO_POS_LEDGER = {
  "72-74": { rotulo: "72–78", limiteSuperior: "20261178999999" },
  "75-78": { rotulo: "72–78", limiteSuperior: "20261178999999" },
  "79-82": { rotulo: "72–82", limiteSuperior: "20261182999999" },
  83: { rotulo: "72–83", limiteSuperior: "20261183999999" },
  "92-202": { rotulo: "72–202", limiteSuperior: "20261202999999" },
  "60-66": {
    rotulo: "50–67",
    limiteInferior: LEDGER_60_66_PISO,
    limiteSuperior: "20261167999999",
  },
};

async function rodarLedger({ ref, token, faixa }) {
  if (!FAIXAS_DE_LEDGER.includes(faixa)) {
    throw new Error(
      `LEDGER inválido: "${faixa}" (esperava uma de: ${FAIXAS_DE_LEDGER.join(", ")})`,
    );
  }
  const ehDa60a66 = faixa === FAIXA_LEDGER_SO_DA_CAF;

  const arquivo = path.join(CONSULTAS_DIR, `ledger-${faixa}.sql`);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- `faixa` já foi conferida contra FAIXAS_DE_LEDGER (lista fixa) acima.
  const insertUnico = fs.readFileSync(arquivo, "utf8");
  conferirHashDoLedger(faixa, insertUnico);
  const total = contarStatements(insertUnico);
  if (total !== 1) {
    throw new Error(
      `ledger-${faixa}.sql tem ${total} statements — precisa ser exatamente 1 INSERT`,
    );
  }
  const esperadas = versoesDoInsert(insertUnico);

  if (ehDa60a66) {
    // LEITURA PRÉVIA (D2): a forma do ledger decide ANTES de qualquer outra
    // coisa. Já registrado = estado explícito, saída 0, nenhuma escrita; qualquer
    // outra forma que não seja a lacuna da CAF PARA (saída 1).
    console.log(
      `=== LEITURA PRÉVIA do ledger ${faixa} (${LEDGER_60_66_PISO}..20261167999999) ===`,
    );
    const previa = classificarLedgerDa60a66(
      await lerLedgerDa60a66({ ref, token }),
      esperadas,
    );
    // "Já registrado" só vale com as âncoras 20261150 e 20261167 TAMBÉM no ledger
    // (a releitura pós-gravação exige o mesmo): 7 linhas sem elas é forma
    // inesperada, não estado explícito.
    if (previa.estado === "JA_REGISTRADO" && previa.guardasPresentes === true)
      throw new LedgerJaRegistrado(faixa);
    if (previa.estado !== "LACUNA") {
      throw new Error(
        `ledger ${faixa} em forma inesperada (${previa.estado}: ${previa.detalhe}${previa.estado === "JA_REGISTRADO" ? "; 20261150/20261167 ausentes" : ""}) — PARAR: nenhuma escrita; alguém mexeu no registro e o diagnóstico vem antes`,
      );
    }
    console.log(
      "Forma do ledger OK: 20261150 e 20261167 presentes, nenhuma das 7 registrada (a lacuna da CAF).",
    );
  }

  console.log(`=== PRÉ-CHECAGEM antes de gravar o ledger ${faixa} ===`);
  await conferirAntesDeGravar({ ref, token, faixa });
  console.log("Pré-checagem OK: todas as linhas relevantes vieram ok=true.");

  console.log(`=== GRAVANDO ledger ${faixa} (endpoint de escrita) ===`);
  // A ÚNICA escrita deste script: o INSERT fixo do arquivo, idempotente
  // por ON CONFLICT DO NOTHING, UMA tentativa só (`gravarUmaVez`).
  await gravarUmaVez({ ref, token, faixa, query: insertUnico, esperadas });
  console.log(
    ehDa60a66
      ? `INSERT do ledger ${faixa} enviado (a leitura a seguir CONFERE o resultado).`
      : `Ledger ${faixa} gravado (ou já estava — ON CONFLICT DO NOTHING).`,
  );

  const {
    rotulo,
    limiteInferior = "20261172000000",
    limiteSuperior,
  } = VERIFICACAO_POS_LEDGER[faixa];
  const verificacao = `SELECT version, name FROM supabase_migrations.schema_migrations WHERE version BETWEEN '${limiteInferior}' AND '${limiteSuperior}' ORDER BY version;`;
  let linhas;
  try {
    const corpo = await chamarLeitura({ ref, token, query: verificacao });
    linhas = extrairLinhas(corpo);
  } catch (erro) {
    if (!ehDa60a66) throw erro;
    if (erro && (erro.status === 401 || erro.status === 403)) throw erro;
    throw new Error(
      `o INSERT do ledger ${faixa} foi enviado, mas a leitura de conferência falhou (${erro?.message ?? erro}): reconcilie POR LEITURA (9a-conferir-60-a-66-aplicado e supabase_migrations.schema_migrations) antes de qualquer nova tentativa`,
    );
  }
  let tabela;
  try {
    tabela = formatarTabela(linhas);
  } catch {
    // linha fora do formato (null, não objeto): a classificação abaixo PARA com a
    // mensagem certa; aqui só se evita que a impressão da tabela a esconda.
    tabela = JSON.stringify(linhas);
  }
  escreverResumo(
    `## Ledger ${rotulo} depois da gravação de \`${faixa}\`\n\n\`\`\`\n${tabela}\n\`\`\``,
  );
  if (ehDa60a66) {
    // A leitura posterior CONFERE: exatamente as 7, com os nomes, e 150 e 167.
    const depois = classificarLedgerDa60a66(linhas, esperadas);
    if (depois.estado !== "JA_REGISTRADO" || !depois.guardasPresentes) {
      throw new Error(
        `leitura pós-gravação do ledger ${faixa} NÃO bate com as 7 linhas esperadas (${depois.estado}: ${depois.detalhe}${depois.estado === "JA_REGISTRADO" ? "; 20261150/20261167 ausentes" : ""}) — o INSERT foi enviado: reconcilie antes de qualquer nova tentativa`,
      );
    }
    console.log(
      "Leitura pós-gravação OK: as 7 versões 20261160..20261166 estão no ledger com os nomes do ledger-60-66.sql, e 20261150/20261167 continuam lá.",
    );
  }
}

async function main() {
  const projeto = process.env.PROJETO || "loja";
  // A loja do cadastro (null se o projeto não existe: aí vale o caminho de
  // sempre — segredo legado e, adiante, `resolverRef` recusa "projeto desconhecido").
  const loja = lojasCadastro.lojaDoProjeto(projeto, CADASTRO_DE_LOJAS);
  // Lojas ASSINANTES explícitas (hoje CAF e Savy; qualquer loja nova do cadastro):
  // SÓ o segredo próprio de cada uma, pelo NOME que o cadastro dá (`segredoDoToken`).
  // Sem ele, PARA — nunca tenta SUPABASE_ACCESS_TOKEN (o de `loja`/`sandbox`), o
  // segredo de outra loja nem outro alvo.
  const explicita = loja?.classe === "assinante";
  const semAcesso = explicita ? lojasCadastro.semAcessoDaLoja(loja) : null;
  const token = explicita
    ? process.env[loja.segredoDoToken]
    : process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    console.error(explicita ? semAcesso : "SEM SUPABASE_ACCESS_TOKEN");
    process.exit(1);
    return;
  }
  const ledgerPedido = process.env.LEDGER;
  // MAPA EXPLÍCITO (D4): quais faixas cada loja explícita aceita. Qualquer outro
  // alvo (`loja`, `sandbox`, lojas de teste e lojas novas) recusa as duas, ANTES de
  // qualquer requisição. O `if` do job `ledger` do workflow espelha este mapa.
  const faixasDoAlvo = Object.hasOwn(
    FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA,
    projeto,
  )
    ? FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA[projeto]
    : [];
  const ledgerRecusadoNaLojaExplicita =
    ledgerPedido && !faixasDoAlvo.includes(ledgerPedido);
  if (explicita && ledgerRecusadoNaLojaExplicita) {
    // O ledger GRAVA em supabase_migrations.schema_migrations e as faixas dele
    // (72..83) não são deste lote: a loja explícita só lê — EXCETO os backfills
    // históricos do mapa acima (a CAF: 92-202 e 60-66; a Savy: 92-202), que só
    // gravam depois da pré-checagem (8e / 9a). Loja nova: nenhuma faixa.
    console.error(
      MENSAGEM_LEDGER_RECUSADO_POR_LOJA[projeto] ??
        `FALHOU: o ledger não roda para ${projeto} (loja assinante explícita: só leitura neste script; os backfills 92-202 e 60-66 são só das lojas que já os tinham declarados)`,
    );
    process.exit(1);
    return;
  }
  const lojasDaFaixa = Object.entries(FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA)
    .filter(([, faixas]) => faixas.includes(ledgerPedido))
    .map(([nome]) => nome);
  if (ledgerPedido && lojasDaFaixa.length > 0 && !explicita) {
    // Os backfills 92-202 e 60-66 são das lojas explícitas (segredo próprio +
    // expected_sha): `loja`/`sandbox` não os gravam, nem com a pré-checagem verde.
    console.error(
      `FALHOU: a faixa ${ledgerPedido} do ledger só roda para ${lojasDaFaixa.join(" ou ")}, não para ${projeto}`,
    );
    process.exit(1);
    return;
  }

  let ref;
  try {
    ref = resolverRef(projeto);
  } catch (erro) {
    console.error("FALHOU:", erro.message);
    process.exit(1);
    return;
  }

  const faixaDeLedger = process.env.LEDGER;
  const consulta = process.env.CONSULTA;

  try {
    if (faixaDeLedger) {
      await rodarLedger({ ref, token, faixa: faixaDeLedger });
      return;
    }
    if (!consulta) {
      throw new Error("nem CONSULTA nem LEDGER foram informados");
    }
    if (consulta === "backups") {
      await rodarBackups({ ref, token });
      return;
    }
    await rodarConsulta({ ref, token, consulta });
  } catch (erro) {
    if (erro instanceof LedgerJaRegistrado) {
      // Estado explícito, não falha: nada a gravar, saída 0, sem escrita.
      console.log(erro.message);
      return;
    }
    if (explicita && (erro.status === 401 || erro.status === 403)) {
      console.error(`FALHOU: ${semAcesso} (HTTP ${erro.status})`);
    } else {
      console.error("FALHOU:", erro.message);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

// Sobre o GitHub Environment "banco-da-loja" com revisor obrigatório
// (sugestão da revisão da rodada 2): NÃO foi adicionado. Motivo medido, não
// preferência: quando um workflow referencia um `environment:` que ainda
// não existe no repositório, o GitHub Actions CRIA um automaticamente, SEM
// nenhuma regra de proteção, e o job SEGUE RODANDO na hora — não falha
// fechado. (Vários relatos de bypass exatamente por isso: nome digitado
// errado ou ambiente nunca criado vira "sem revisor nenhum", em silêncio,
// e quem olha o YAML acha que há uma trava.) Colocar `environment:
// banco-da-loja` aqui SEM o dono já ter criado o ambiente manualmente em
// Settings → Environments (com ele mesmo como revisor obrigatório) daria
// uma falsa sensação de trava: o primeiro `GRAVAR` rodaria direto, sem
// aprovação nenhuma, e o YAML pareceria dizer o contrário. Preferi não
// escrever uma proteção que só funciona depois de um passo manual que este
// PR não força — a pré-checagem de schema (`conferirAntesDeGravar`) é a
// trava que já vale a partir deste commit, sem pré-requisito. Se o dono
// quiser o Environment depois de criar/configurar em Settings →
// Environments, é um `environment: banco-da-loja` de uma linha no job
// `ledger`.

// Exportado para tests/ci_conferir_banco_test.ts. O guarda acima existe pelo
// mesmo motivo do scripts/db-apply.cjs: sem ele, importar o módulo chamaria
// a Management API de verdade.
module.exports = {
  REFS_POR_PROJETO,
  resolverRef,
  veredictoDaConsulta,
  listarConsultas,
  ehCaractereDeIdentificador,
  dividirEmStatements,
  contarStatements,
  comGuardaSomenteLeitura,
  extrairLinhas,
  formatarTabela,
  resumoDeBackups,
  chamarManagementApi,
  chamarLeitura,
  chamarEscrita,
  buscarBackups,
  conferirAntesDeGravar,
  conferirRolFechado,
  classificarLedgerDa60a66,
  versoesDoInsert,
  gravarUmaVez,
  rodarLedger,
  LedgerJaRegistrado,
  ROL_DA_9A,
  ROL_DA_8E,
  ROL_DA_8K,
  ROL_DA_10A,
  ROL_DA_10B,
  ROL_DA_11A,
  ROL_DA_11B,
  ROL_DA_12A,
  ROL_DA_12B,
  ROL_DA_14A,
  ROL_DA_14B,
  ROL_DA_15A,
  ROL_DA_15B,
  ROL_DA_16A,
  ROL_DA_16B,
  ROL_DA_17A,
  ROL_DA_17B,
  ROL_DA_19A,
  ROL_DA_19B,
  ROL_DA_20A,
  ROL_DA_20B,
  ROL_DA_21A,
  ROL_DA_21B,
  ROL_DA_22A,
  ROL_DA_22B,
  ROL_DA_23A,
  ROL_DA_23B,
  ROL_DA_24A,
  ROL_DA_24B,
  ROL_DA_25A,
  ROL_DA_25B,
  ROL_DA_26A,
  ROL_DA_26B,
  ROL_DA_27A,
  ROL_DA_27B,
  ROL_DA_30A,
  ROL_DA_30B,
  ROL_DA_33A,
  ROL_DA_33B,
  ROL_DA_31A,
  ROL_DA_31B,
  ROL_DA_28A,
  ROL_DA_28B,
  ROL_DA_29A,
  ROL_DA_29B,
  ROL_DA_32A,
  ROL_DA_32B,
  ROL_DA_34A,
  ROL_DA_34B,
  ROL_DA_35A,
  ROL_DA_35B,
  ROL_DA_36A,
  ROL_DA_36B,
  ROL_DA_37A,
  ROL_DA_37B,
  ROL_DA_38A,
  ROL_DA_38B,
  ROL_DA_39A,
  ROL_DA_39B,
  ROL_DA_40A,
  ROL_DA_40B,
  ROL_DA_41A,
  ROL_DA_41B,
  ROL_DA_43A,
  ROL_DA_43B,
  ROL_DA_45A,
  ROL_DA_45B,
  ROL_DA_46A,
  ROL_DA_46B,
  ROL_DA_47A,
  ROL_DA_47B,
  ROL_DA_48A,
  ROL_DA_48B,
  ROL_DA_49A,
  ROL_DA_49B,
  ROL_DA_50A,
  ROL_DA_50B,
  ROL_DA_51A,
  ROL_DA_51B,
  ROL_DA_52A,
  ROL_DA_52B,
  ROL_DA_185,
  ROL_DA_188A,
  ROL_DA_188B,
  ROL_DA_265A,
  ROL_DA_265B,
  ROL_DA_266,
  ROL_DA_267A,
  ROL_DA_267B,
  ROL_DA_268A,
  ROL_DA_268B,
  ROL_DA_269,
  ROL_DA_270A,
  ROL_DA_270B,
  ROL_FECHADO_POR_CONSULTA,
  estruturaDoRolFechado,
  FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA,
  IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER,
  CONSULTAS_DA_PRE_CHECAGEM_DO_LEDGER,
  VERIFICACAO_POS_LEDGER,
  SHA256_DO_LEDGER,
  conferirHashDoLedger,
  main,
  CONSULTAS_DIR,
};
