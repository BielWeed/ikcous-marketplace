#!/usr/bin/env node
/**
 * Prova, apply e verificação das migrations NO BANCO DE UMA LOJA, pela API de
 * gestão do Supabase. Chamado pelo passo "Prova, apply e verificação" de
 * `.github/workflows/aplicar-migrations.yml` — a disciplina inteira (gate de
 * transporte, guarda do ledger, prova BEGIN/ROLLBACK, envelope REPEATABLE READ
 * com impressão digital, ESTADO DESCONHECIDO sem retry) está descrita no
 * cabeçalho daquele workflow e nos comentários do corpo abaixo.
 *
 * USO (variáveis de ambiente, as MESMAS que o passo do workflow passa):
 *   PROJETO             o nome EXATO de uma loja de scripts/frota/lojas.json
 *                       (nome desconhecido: RECUSADO antes de ler segredo).
 *   MIGRACOES           arquivos de supabase/migrations/ separados por
 *                       vírgula, na ordem (vazio = só gate e fingerprint).
 *   PERMITIR_REAPLICAR  só o texto exato "true" libera a guarda do ledger.
 *   <segredoDoToken>    o segredo da loja, pelo nome do cadastro (hoje
 *                       SUPABASE_ACCESS_TOKEN, SUPABASE_ACCESS_TOKEN_IKCOUS ou
 *                       SUPABASE_ACCESS_TOKEN_SAVY); nunca outro.
 * Roda com a RAIZ do repositório como diretório atual (o checkout do runner):
 * os caminhos do corpo (scripts/…, supabase/migrations/…) são relativos a ela.
 * Sai 0 com "FIM: tudo aplicado e verificado."; qualquer recusa ou falha sai 1.
 *
 * MUDANÇA DE LUGAR (01/12/2026, T1 do plano E2 "um disparo por versão"): até
 * af36f9a56 este corpo era um `node -e "…"` dentro do YAML. Ele veio SEM
 * mudança de lógica — só os escapes do bash desfeitos e o recuo — e roda
 * dentro de uma função que recebe o `require` do `node -e` (relativo ao
 * diretório atual, não a este arquivo), para que `require('./scripts/…')`
 * continue resolvendo igual. tests/publicacao_aplicar_migrations_test.ts
 * compara o corpo com o `node -e` de af36f9a56 e roda este arquivo num node
 * filho com fetch falso. Pelo mesmo motivo o corpo não passa pelo formatador
 * (biome-ignore abaixo) e o biome.json desliga, SÓ para este arquivo, as três
 * regras de estilo que pediriam reescrever o corpo (useTemplate,
 * useOptionalChain, noUnusedVariables) — as demais continuam valendo; no YAML
 * nenhuma regra olhava este código.
 *
 * TRAVA NO BANCO e CERCA DA LISTA (01/12/2026): as ÚNICAS mudanças de
 * lógica depois da mudança de lugar. Elas moram em blocos
 * TRAVA_DO_BANCO_INICIO/FIM (a linha do marcador é só o comentário) mais a
 * linha que monta o envelope; o controle de equivalência tira os blocos,
 * desfaz essa linha e exige o node -e de af36f9a56 (ver os blocos no corpo).
 */
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- corpo movido sem mudança (ver acima): as chaves são nomes de seção fixos, índices de caractere e nomes de arquivo já aprovados pela regex estrita NOME_MIGRATION/NOME_ROLLBACK antes de qualquer leitura; o caminho é sempre supabase/migrations/<nome validado>. */
const { createRequire } = require("node:module");
const path = require("node:path");

// biome-ignore format: corpo movido sem mudança do node -e de af36f9a56; formatar trocaria aspas e quebras e esconderia a prova de que é o mesmo código.
(function aplicarMigrations(require) {
  // CORPO_DO_APPLY_INICIO
  const fs = require('node:fs');
  // RESOLVE_REF_INICIO — o projeto é uma chave do cadastro
  // scripts/frota/lojas.json (nunca mais texto livre no path da
  // URL): achado da revisão de risco do conferir-banco-da-loja,
  // rodada 2 — 'projeto_ref' cru habilitava '<ref>/restart#' (POST
  // para outro endpoint) e 'x/../outroref.../database/query#' (a
  // query indo para OUTRO projeto), com um token válido para toda a
  // conta. O passo anterior já recusou loja desconhecida; aqui é a
  // segunda trava, no próprio código que monta a URL.
  const lojas = require('./scripts/frota/lojas.cjs');
  const projeto = process.env.PROJETO;
  const loja = lojas.lojaDoProjeto(projeto, lojas.carregarLojas());
  if (!loja) {
    console.error('RECUSADO (projeto desconhecido): ' + lojas.textoSeguro(projeto)); process.exit(1);
  }
  const ref = loja.ref;
  if (!/^[a-z]{20}$/.test(ref)) {
    console.error('RECUSADO (ref inválido): ' + ref); process.exit(1);
  }
  // RESOLVE_REF_FIM
  // Lojas assinantes explícitas (CAF, Savy e as que o cadastro trouxer):
  // SÓ o segredo próprio de cada uma, pelo nome segredoDoToken do
  // cadastro. Sem ele PARA — nunca tenta SUPABASE_ACCESS_TOKEN (o de
  // loja/sandbox), o segredo de outra loja nem outro alvo.
  const explicita = loja.classe === 'assinante';
  const SEM_ACESSO = lojas.semAcessoDaLoja(loja);
  const token = process.env[loja.segredoDoToken];
  if (!token) { console.error(explicita ? SEM_ACESSO : 'SEM SUPABASE_ACCESS_TOKEN'); process.exit(1); }

  async function sql(titulo, query) {
    const r = await fetch(
      'https://api.supabase.com/v1/projects/' + ref + '/database/query',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
        // Sem timeout próprio a chamada ficaria pendurada; com ele,
        // o apply vira ESTADO DESCONHECIDO (ver aplicarEnvelope).
        signal: AbortSignal.timeout(300000),
      },
    );
    const corpo = await r.text();
    // 401/403 na CAF ou na Savy explícitas = PARADA com o bloqueio
    // concreto, sem tentar outro segredo nem outro alvo.
    if (explicita && (r.status === 401 || r.status === 403)) {
      throw new Error(titulo + ' -> HTTP ' + r.status + ': ' + SEM_ACESSO);
    }
    // Sucesso = 201 (o documentado em v1-run-a-query) ou 200 (tolerado,
    // comportamento de versões anteriores). Qualquer outro status,
    // inclusive outro 2xx (202, 204: sem resultado garantido), PARA.
    if (r.status !== 201 && r.status !== 200) {
      throw new Error(titulo + ' -> HTTP ' + r.status + ' (esperado 201, o sucesso documentado; 200 tolerado): ' + corpo.slice(0, 300));
    }
    if (corpo.includes('"error"') || corpo.includes('"message":"')) {
      throw new Error(titulo + ' -> ' + corpo.slice(0, 300));
    }
    return corpo;
  }

  // ENVELOPE_INICIO — impressão digital no limite de CADA arquivo.
  // O apply de cada arquivo (migration OU rollback-manual) é UMA
  // transação REPEATABLE READ: impressão digital ANTES, o corpo,
  // impressão digital DEPOIS (mesmo snapshot — o cron e o webhook
  // mudam pedido legitimamente e não entram na comparação), e o
  // RAISE EXCEPTION da divergência acontece ANTES do COMMIT: a
  // transação inteira volta. O SQL mora em
  // scripts/publicacao/impressao-digital.sql (versionado e testado
  // em PG local); aqui só se monta o envelope.
  const CONF = require('./scripts/publicacao/conferir-banco.cjs');
  function secoesDoEnvelope() {
    const secoes = {};
    const texto = fs.readFileSync('scripts/publicacao/impressao-digital.sql', 'utf8');
    for (const bloco of texto.split(/^-- @@SECAO /m).slice(1)) {
      const fim = bloco.indexOf('\n');
      secoes[bloco.slice(0, fim).trim()] = bloco.slice(fim + 1);
    }
    for (const nome of ['abrir', 'fechar', 'fresca', 'gate']) {
      if (!secoes[nome]) throw new Error('impressao-digital.sql sem a secao ' + nome);
    }
    return secoes;
  }
  // Pula espaço e comentários (de linha e de bloco ANINHÁVEL, como o
  // Postgres) até a primeira palavra do comando. Uma regex não
  // aninha: /* a /* b */ COMMIT; */ é UM comentário só.
  function inicioDoStatement(s) {
    let i = 0;
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('--', i)) {
        while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++;
        continue;
      }
      if (s.startsWith('/*', i)) {
        let nivel = 1;
        i += 2;
        while (i < s.length && nivel > 0) {
          if (s.startsWith('/*', i)) { nivel++; i += 2; }
          else if (s.startsWith('*/', i)) { nivel--; i += 2; }
          else i++;
        }
        continue;
      }
      break;
    }
    return s.slice(i).toUpperCase();
  }
  // Só o que ENCERRA ou REABRE a transação do envelope. SAVEPOINT,
  // RELEASE e ROLLBACK TO não encerram a transação: passam. Quem
  // separa os comandos (e portanto ignora COMMIT dentro de
  // dollar-quote, string, identificador e comentário) é o lexer de
  // conferir-banco.cjs (dividirEmStatements), o mesmo que a barreira
  // de só-leitura usa; tests/banco/impressao-digital-viva.cjs mede
  // o veredito dele contra o Postgres real num corpus adversarial.
  const CONTROLE_DE_TRANSACAO = /^(BEGIN|START\s+TRANSACTION|COMMIT|END|ABORT|ROLLBACK(?!\s+(TO|PREPARED)\b)|PREPARE\s+TRANSACTION|SET\s+TRANSACTION)\b/;
  // Recusa o que quebraria o envelope: um COMMIT/ROLLBACK de topo
  // fecharia a transação ANTES da conferência (a recusa deixaria
  // de ser possível), e um arquivo sem ';' final engoliria o
  // primeiro comando da conferência.
  function conferirCorpo(arquivo, corpo) {
    for (const s of CONF.dividirEmStatements(corpo)) {
      if (CONTROLE_DE_TRANSACAO.test(inicioDoStatement(s))) {
        throw new Error('RECUSADO (controle de transacao no topo do arquivo; o envelope perderia a recusa antes do COMMIT): ' + arquivo);
      }
    }
    if (CONF.contarStatements(corpo + '\nSELECT 1') === CONF.contarStatements(corpo)) {
      throw new Error('RECUSADO (o arquivo termina sem ponto e virgula): ' + arquivo);
    }
  }
  // REGISTRO NO LEDGER (supabase_migrations.schema_migrations), o MESMO
  // formato de scripts/db-apply.cjs e dos ledger-*.sql: (version, name)
  // com ON CONFLICT (version) DO NOTHING, version = os 14 dígitos e name
  // = o resto do nome sem .sql. Vai DENTRO da mesma transação do apply,
  // entre o corpo e a impressão digital DEPOIS: se o corpo falha, ou se
  // este INSERT falha (schema ausente, sem permissão), a transação
  // inteira volta e nada fica gravado; se a impressão digital divergir,
  // o RAISE também desfaz o registro. DESFAZER (decisão da sessão
  // principal, 06/10/2026: o ledger é a fonte da prontidão das lojas e
  // não pode mentir depois de um desfazer): arquivo rollback-manual-
  // <14 dígitos>_<nome>.sql executa DELETE ... WHERE version = '<14
  // dígitos>' na MESMA posição e na MESMA transação do corpo do
  // rollback (se o corpo falhar, a linha fica). A versão sai SÓ do nome
  // do arquivo, por regex estrita (14 dígitos), nunca de texto livre; o
  // nome já passou pelo padrão estrito [a-z0-9_-], então entra literal
  // no SQL sem escape. A impressão digital só olha tabelas do schema
  // public (impressao-digital.sql): o ledger não conta como dado
  // existente alterado.
  function registroNoLedger(arquivo) {
    const Q = String.fromCharCode(39);
    const r = /^rollback-manual-([0-9]{14})_[a-z0-9_-]+\.sql$/.exec(arquivo || '');
    if (r) return 'DELETE FROM supabase_migrations.schema_migrations WHERE version = ' + Q + r[1] + Q + ';';
    const m = /^([0-9]{14})_([a-z0-9_-]+)\.sql$/.exec(arquivo || '');
    if (!m) return '';
    return 'INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES (' + Q + m[1] + Q + ', ' + Q + m[2] + Q + ') ON CONFLICT (version) DO NOTHING;';
  }
  // TRAVA_DO_BANCO_INICIO — dois applies na MESMA loja nunca se cruzam
  // (01/12/2026, plano E2: com 150-300 lojas e o robô de um disparo por
  // versão, o grupo de concorrência do GitHub não basta — o frota.yml e um
  // aplicar-migrations.yml manual não dividem grupo). A trava mora NO
  // BANCO, dentro da MESMA transação do envelope, logo depois da
  // impressão digital ANTES e antes do corpo:
  //   pg_try_advisory_xact_lock(20261201, 1)
  // Chave fixa de DUAS partes int4 (20261201 = o dia em que nasceu; 1 =
  // aplicar migrations). O espaço de duas chaves não cruza com o de uma
  // chave bigint (pg_locks: objsubid 2 contra 1), e as funções do app só
  // usam uma chave bigint (hashtext/hashtextextended).
  // POR QUE DE TRANSAÇÃO E NÃO DE SESSÃO: cada sql() é uma requisição
  // HTTP à API de gestão, que não documenta reuso de conexão (o
  // postgres-meta abre o pool por requisição e o fecha no fim). Uma trava
  // de sessão pega numa requisição ou morre com ela (não serializa nada)
  // ou fica presa numa conexão reaproveitada que o unlock de outra
  // requisição não alcança (pg_advisory_unlock só solta a do próprio
  // backend) — e toda aplicação seguinte na loja seria recusada. A de
  // transação some sozinha no COMMIT, no RAISE e na queda da conexão:
  // não há o que liberar. É a try_ (não a que espera): a segunda
  // aplicação RECUSA na hora, sem ficar na fila do statement_timeout.
  // A CONFERÊNCIA DO LEDGER entra SOB a trava: a guarda de leitura lá
  // embaixo roda antes, noutra requisição e sem trava; entre ela e este
  // envelope outra aplicação pode ter registrado a mesma versão, e o
  // INSERT ... ON CONFLICT DO NOTHING esconderia a reaplicação do corpo.
  // Aqui a versão já registrada RECUSA (salvo permitir_reaplicar=true, o
  // mesmo critério da guarda; o rollback-manual não reconfere). Desde a
  // TRANCA DO LEDGER (abaixo), nenhuma outra comita no ledger depois da
  // foto deste envelope: a reconferência vê o estado do banco.
  // LIMITE: a trava é por ARQUIVO (por requisição), não pela lista
  // inteira — duas listas DIFERENTES podem intercalar arquivos. Quem
  // acusa a intercalação é a CERCA DA LISTA, logo abaixo.
  // Os RAISE montam o marcador com % para que ele exista só na MENSAGEM
  // do erro, nunca no texto da consulta: só vira recusa conhecida
  // (aplicarEnvelope) o que o Postgres de fato levantou.
  const CHAVE_DA_TRAVA = '20261201, 1';
  // TRANCA DO LEDGER (01/12/2026, fecha a janela que a foto deixava): a
  // PRIMEIRA instrução do envelope, logo depois do BEGIN e antes da
  // impressão digital ANTES (o primeiro SELECT), e também da prova:
  //   LOCK TABLE supabase_migrations.schema_migrations
  //     IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  // POR QUE ANTES DA FOTO: em REPEATABLE READ "a transaction's view of
  // data will be frozen when its first SELECT or data modification
  // statement begins", e é por isso que a doc do LOCK manda executá-lo
  // "before executing any SELECT or data modification statement"
  // (postgresql.org/docs/current/sql-lock.html); o LOCK não congela a
  // foto. Com a trava de advisory acima (que vem DEPOIS da impressão
  // digital ANTES), outra aplicação que COMMITASSE durante essa varredura
  // ficava fora da foto: a contagem da cerca e a reconferência não a viam.
  // POR QUE SHARE ROW EXCLUSIVE: conflita com ROW EXCLUSIVE — o modo de
  // todo INSERT/DELETE/UPDATE no ledger, inclusive de quem NÃO usa a
  // trava de advisory (supabase db push, o job do ledger) — e é
  // "self-exclusive so that only one session can hold it at a time"; NÃO
  // conflita com ACCESS SHARE (SELECT, pg_dump)
  // (postgresql.org/docs/current/explicit-locking.html, tabela 13.2).
  // Some no COMMIT, no RAISE e na queda da conexão, como a de advisory.
  // POR QUE NOWAIT: a segunda aplicação RECUSA na hora (SQLSTATE 55P03,
  // 'could not obtain lock on relation'), em vez de esperar até o
  // statement_timeout. A recusa é por TEXTO da mensagem do Postgres, não
  // por marcador de RAISE: um bloco DO que pegasse a exceção tiraria a
  // foto ANTES do LOCK (todo comando que roda código tira a foto ao
  // começar), e o LOCK precisa ser um comando solto. A mensagem só
  // existe quando o Postgres de fato não conseguiu a tranca, e a tranca é
  // o 1º comando: nada do arquivo rodou. Também recusa (raro) se um
  // vacuum/analyze automático estiver passando no ledger naquele instante
  // (SHARE UPDATE EXCLUSIVE conflita): rodar de novo resolve.
  // PERMISSÃO: o modo exige UPDATE, DELETE, TRUNCATE ou MAINTAIN na
  // tabela (só INSERT não basta, mesma página da doc). Sem ela, 42501
  // 'permission denied for table schema_migrations' = recusa clara: nada
  // segue sem a tranca. A PROVA pega a mesma tranca para isso aparecer
  // nela (que sempre volta), antes de qualquer apply da lista.
  // A trava de advisory continua, agora SOB a tranca: é a segunda linha
  // contra uma aplicação que ainda rode a versão sem a tranca.
  const TRANCA_O_LEDGER = 'LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;';
  const BEGIN_DO_ENVELOPE = 'BEGIN ISOLATION LEVEL REPEATABLE READ;\n';
  const LEDGER_TRANCADO_POR_OUTRA = /could not obtain lock on relation \\?"(?:supabase_migrations\.)?schema_migrations\\?"/;
  const SEM_PERMISSAO_NO_LEDGER = /permission denied for table (?:supabase_migrations\.)?schema_migrations\b/;
  function abrirTrancado(abrir) {
    if (!abrir.startsWith(BEGIN_DO_ENVELOPE)) {
      throw new Error('impressao-digital.sql: a secao abrir nao comeca com ' + BEGIN_DO_ENVELOPE.trim() + '; sem isso a tranca do ledger nao seria a 1a instrucao. Nada foi aplicado.');
    }
    return BEGIN_DO_ENVELOPE + TRANCA_O_LEDGER + '\n' + abrir.slice(BEGIN_DO_ENVELOPE.length);
  }
  // A recusa CONHECIDA da tranca (prova ou apply), ou null.
  function recusaDaTranca(motivoDoBanco, arquivo, nasProvas) {
    const onde = nasProvas
      ? 'a prova sempre volta, e a tranca é a 1ª instrução dela'
      : 'a tranca é a 1ª instrução da própria transação, e a recusa a desfez inteira. Os arquivos anteriores desta lista que saíram como "=== APLICADA" continuam aplicados';
    if (LEDGER_TRANCADO_POR_OUTRA.test(motivoDoBanco)) {
      return new Error('RECUSADO (outra aplicação de migrations está rodando nesta loja): ' + arquivo + ' | Nada deste arquivo foi aplicado: ' + onde + '. O ledger desta loja está trancado por outra transação que grava nele (outra aplicação, um supabase db push, ou um vacuum passando no ledger). Espere a outra terminar e rode de novo (a guarda do ledger dirá o que ela já aplicou).');
    }
    if (SEM_PERMISSAO_NO_LEDGER.test(motivoDoBanco)) {
      return new Error('RECUSADO (sem permissão para trancar o ledger desta loja): ' + arquivo + ' | Nada deste arquivo foi aplicado: ' + onde + '. O papel da API precisa de UPDATE, DELETE, TRUNCATE ou MAINTAIN em supabase_migrations.schema_migrations (só INSERT não basta para SHARE ROW EXCLUSIVE); sem a tranca nada segue.');
    }
    return null;
  }
  async function provaDoArquivo(sqlFn, arquivo, texto) {
    try {
      return await sqlFn('prova ' + arquivo, texto);
    } catch (e) {
      throw recusaDaTranca(String(e && e.message), arquivo, true) || e;
    }
  }
  // CERCA DA LISTA (01/12/2026, achado da revisão Opus da trava): lista A
  // = [m1, m2] e lista B = [m3], com m2 e m3 recriando a mesma função; se
  // m3 cai entre m1 e m2, a m2 devolve o corpo velho, as duas versões
  // ficam no ledger e nada avisa (o robô de transporte local roda fora do
  // grupo de concorrência do GitHub). A cerca: ANTES da lista, UMA leitura
  // do ledger guarda quantas linhas ele tem (N0) e quais versões da lista
  // já estão nele; cada envelope confere, SOB a trava, que o ledger tem
  // EXATAMENTE N0 mais o que esta execução já gravou — diferente, RAISE
  // LISTA_INTERCALADA antes do corpo, e a transação volta inteira.
  // A CONTA de cada arquivo que COMMITOU sai do registro que o próprio
  // envelope carrega (registroNoLedger), contra as versões presentes:
  //   migration (INSERT … ON CONFLICT DO NOTHING): +1 se a versão NÃO
  //     estava; 0 se já estava (permitir_reaplicar=true reaplica sem linha
  //     nova; a mesma versão repetida na lista soma uma vez só);
  //   rollback-manual (DELETE … WHERE version): -1 se a versão estava; 0
  //     se não estava (o corpo que já apaga a própria linha dá o mesmo -1:
  //     o DELETE do envelope não acha mais nada).
  // A PROVA (BEGIN … ROLLBACK) não conta: volta sempre. Nenhum dos modos
  // deixa a conta ambígua, então a cerca vale nos três. Uma falha de
  // envelope PARA a lista inteira (aplicarEnvelope), então só avança a
  // conta o arquivo que saiu como "=== APLICADA".
  // A FOTO: o envelope é REPEATABLE READ e a foto nasce na impressão
  // digital ANTES; como a TRANCA DO LEDGER (acima) vem antes dela, nenhuma
  // escrita no ledger comita entre a foto e o COMMIT deste envelope, e a
  // foto já vê tudo o que comitou antes da tranca: a contagem é a do banco.
  // LIMITE: um corpo de migration que grave OUTRA versão no ledger faz a
  // cerca recusar o arquivo seguinte (recusa conhecida, nada aplicado).
  let cercaDaLista = null;
  function versaoDaLista(arquivo) {
    const m = /^(?:rollback-manual-)?([0-9]{14})_[a-z0-9_-]+\.sql$/.exec(arquivo || '');
    return m ? m[1] : null;
  }
  async function abrirCercaDaLista(sqlFn, arquivos) {
    const Q = String.fromCharCode(39);
    const falha = (motivo) => new Error('FALHOU a contagem do ledger (cerca da lista): ' + motivo + ' | Sem a contagem não há como saber se outra aplicação grava no ledger desta loja durante esta lista. Nada foi aplicado e o run não segue.');
    const versoes = [...new Set(arquivos.map(versaoDaLista))];
    if (versoes.length === 0 || versoes.includes(null)) throw falha('arquivo sem versão de 14 dígitos na lista');
    const consulta = 'SELECT count(*)::int AS linhas, coalesce(string_agg(version, ' + Q + ',' + Q + ' ORDER BY version) FILTER (WHERE version = ANY(ARRAY[' + versoes.map((v) => Q + v + Q).join(', ') + '])), ' + Q + Q + ') AS presentes FROM supabase_migrations.schema_migrations;';
    let texto;
    try {
      texto = await sqlFn('contagem do ledger', consulta);
    } catch (e) {
      throw falha(String(e && e.message).slice(0, 300));
    }
    let linhas;
    try {
      linhas = JSON.parse(texto);
    } catch (e) {
      throw falha('a resposta não é JSON');
    }
    if (!Array.isArray(linhas)) throw falha('a resposta não é uma lista de linhas');
    const planas = linhas.flat();
    if (planas.length !== 1) throw falha('esperava 1 linha, vieram ' + planas.length);
    const l = planas[0];
    if (!l || typeof l !== 'object' || Array.isArray(l) || !Number.isSafeInteger(l.linhas) || l.linhas < 0 || typeof l.presentes !== 'string') {
      throw falha('a linha não tem linhas (inteiro) e presentes (texto)');
    }
    const presentes = l.presentes.split(',').filter(Boolean);
    if (presentes.some((v) => !versoes.includes(v))) throw falha('versão presente fora da lista');
    cercaDaLista = { esperado: l.linhas, presentes: new Set(presentes) };
    console.log('CERCA DA LISTA: o ledger desta loja tem ' + l.linhas + ' linhas antes desta lista; cada envelope confere, sob a trava, essa contagem mais o que a lista já gravou.');
  }
  function avancarCercaDaLista(arquivo) {
    if (!cercaDaLista) return;
    const v = versaoDaLista(arquivo);
    if (/^rollback-manual-/.test(arquivo)) {
      if (cercaDaLista.presentes.delete(v)) cercaDaLista.esperado -= 1;
    } else if (!cercaDaLista.presentes.has(v)) {
      cercaDaLista.presentes.add(v);
      cercaDaLista.esperado += 1;
    }
  }
  function travaDoBanco(arquivo) {
    const Q = String.fromCharCode(39);
    const m = /^([0-9]{14})_[a-z0-9_-]+\.sql$/.exec(arquivo || '');
    const reconferir = m && process.env.PERMITIR_REAPLICAR !== 'true';
    let cerca = '';
    if (cercaDaLista) {
      const esperado = cercaDaLista.esperado;
      if (!Number.isSafeInteger(esperado) || esperado < 0) throw new Error('cerca da lista com contagem inválida: ' + esperado);
      cerca = '  SELECT count(*) INTO v_linhas FROM supabase_migrations.schema_migrations;\n' +
        '  IF v_linhas <> ' + esperado + ' THEN\n' +
        '    RAISE EXCEPTION ' + Q + 'LISTA_%: outra aplicacao de migrations gravou no ledger desta loja durante esta lista (esperava % linhas, achou %); nada deste arquivo foi aplicado; reconfira o banco antes de seguir' + Q + ', ' + Q + 'INTERCALADA' + Q + ', ' + esperado + ', v_linhas;\n' +
        '  END IF;\n';
    }
    return 'DO $trava$\nDECLARE\n  v_linhas bigint;\nBEGIN\n' +
      '  IF NOT pg_catalog.pg_try_advisory_xact_lock(' + CHAVE_DA_TRAVA + ') THEN\n' +
      '    RAISE EXCEPTION ' + Q + 'TRAVA_%: outra aplicacao de migrations esta rodando nesta loja; nada deste arquivo foi aplicado' + Q + ', ' + Q + 'OCUPADA' + Q + ';\n' +
      '  END IF;\n' +
      (reconferir
        ? '  IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = ' + Q + m[1] + Q + ') THEN\n' +
          '    RAISE EXCEPTION ' + Q + 'VERSAO_%: ' + m[1] + ' ja esta no ledger desta loja; nada deste arquivo foi aplicado' + Q + ', ' + Q + 'JA_REGISTRADA' + Q + ';\n' +
          '  END IF;\n'
        : '') +
      cerca +
      'END\n$trava$;';
  }
  // TRAVA_DO_BANCO_FIM
  function envelope(corpo, arquivo) {
    const s = secoesDoEnvelope();
    const ledger = registroNoLedger(arquivo);
    return abrirTrancado(s.abrir) + '\n' + travaDoBanco(arquivo) + '\n' + corpo + '\n' + (ledger ? ledger + '\n' : '') + s.fechar;
  }
  // O apply de UM arquivo, numa ÚNICA requisição (BEGIN … COMMIT no
  // mesmo corpo): nunca dependemos de estado de sessão entre
  // requisições — a API não documenta reuso de conexão nem
  // transação. QUALQUER falha depois de enviar (HTTP fora de
  // 200/201, corpo com erro, timeout, rede caindo) deixa o estado
  // DESCONHECIDO: pode ter comitado, ou ter voltado inteira (o RAISE
  // da impressão digital). PARA o workflow inteiro: sem retry, sem
  // ROLLBACK em outra requisição (outra requisição não limpa a
  // conexão da primeira), e a mensagem manda reconciliar por LEITURA.
  async function aplicarEnvelope(sqlFn, arquivo, corpo) {
    try {
      return await sqlFn('apply ' + arquivo, envelope(corpo, arquivo));
    } catch (e) {
      // TRAVA_DO_BANCO_INICIO — a recusa da trava é estado CONHECIDO: o
      // marcador só existe na mensagem que o RAISE do bloco $trava$ levanta,
      // ANTES do corpo; um erro dentro da transação a desfaz inteira e o
      // COMMIT do fim nunca roda. Os arquivos anteriores da lista que já
      // saíram como "=== APLICADA" continuam aplicados.
      const motivoDoBanco = String(e && e.message);
      const daTranca = recusaDaTranca(motivoDoBanco, arquivo, false);
      if (daTranca) throw daTranca;
      if (motivoDoBanco.includes('TRAVA_OCUPADA')) {
        throw new Error('RECUSADO (outra aplicação de migrations está rodando nesta loja): ' + arquivo + ' | Nada deste arquivo foi aplicado: a trava é conferida no começo da própria transação, e a recusa a desfez inteira. Espere a outra aplicação terminar e rode de novo (a guarda do ledger dirá o que ela já aplicou).');
      }
      if (motivoDoBanco.includes('VERSAO_JA_REGISTRADA')) {
        throw new Error('RECUSADO (versão já aplicada nesta loja por outra aplicação, depois da conferência do ledger): ' + arquivo + ' | Nada deste arquivo foi aplicado. Para reaplicar DE PROPÓSITO, rode de novo com permitir_reaplicar=true.');
      }
      if (motivoDoBanco.includes('LISTA_INTERCALADA')) {
        throw new Error('RECUSADO (outra aplicação de migrations gravou no ledger desta loja durante esta lista): ' + arquivo + ' | Nada deste arquivo foi aplicado: a contagem do ledger é conferida sob a trava, antes do corpo, e a recusa desfez a transação inteira. Os arquivos anteriores desta lista que saíram como "=== APLICADA" continuam aplicados. Um arquivo da outra lista pode ter recriado o mesmo objeto que esta lista recria: reconfira o banco antes de seguir (o ledger e a consulta de prova da faixa dizem o que cada aplicação deixou).');
      }
      // TRAVA_DO_BANCO_FIM
      throw new Error('FALHOU no apply de ' + arquivo + ': ' + String(e && e.message).slice(0, 300) + ' | ESTADO DESCONHECIDO: a transação pode ter comitado (timeout, rede ou HTTP caindo depois do envio) ou ter voltado inteira (RAISE antes do COMMIT). Reconciliar o estado por LEITURA ANTES de qualquer nova tentativa: a linha desta versão no ledger (supabase migration list) diz se a transação comitou, porque o registro vai na mesma transação; por OBJETO, a consulta de prova da faixa (ex.: 8e-conferir-92-a-202-aplicado, e a 8a-antes-92-a-202-objetos-e-corpos) do workflow conferir-banco-da-loja.yml. Este workflow não repete sozinho.');
    }
  }
  // GATE DE TRANSPORTE (só leitura). Uma ÚNICA requisição
  // BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; sonda; sleep;
  // sonda; COMMIT; — seção gate do SQL. As duas sondas voltam NUMA
  // linha só (a primeira fica numa variável local da transação), e é
  // essa linha que vale sob QUALQUER formato de multi-statement que a
  // API use (só a última linha não vazia, array de arrays, ou todas
  // achatadas). Formato desconhecido não é sucesso.
  function linhaDasSondas(texto) {
    let j;
    try {
      j = JSON.parse(texto);
    } catch (e) {
      throw new Error('resposta do gate não é JSON');
    }
    if (!Array.isArray(j)) throw new Error('resposta do gate não é um array');
    const planas = [];
    for (const x of j) {
      if (Array.isArray(x)) planas.push(...x);
      else planas.push(x);
    }
    const candidatas = planas.filter((l) => l && typeof l === 'object' && !Array.isArray(l) && 'sonda1' in l && 'sonda2' in l);
    if (candidatas.length !== 1) {
      throw new Error('formato do gate não reconhecido: esperava exatamente 1 linha com sonda1 e sonda2, achou ' + candidatas.length);
    }
    return candidatas[0];
  }
  function avaliarSondas(texto) {
    const motivos = [];
    let s1;
    let s2;
    try {
      const l = linhaDasSondas(texto);
      s1 = typeof l.sonda1 === 'string' ? JSON.parse(l.sonda1) : l.sonda1;
      s2 = typeof l.sonda2 === 'string' ? JSON.parse(l.sonda2) : l.sonda2;
    } catch (e) {
      return { ok: false, motivos: [e.message] };
    }
    if (!s1 || !s2 || typeof s1 !== 'object' || typeof s2 !== 'object') {
      return { ok: false, motivos: ['sondas ilegíveis'] };
    }
    if (s1.isolamento !== 'repeatable read' || s2.isolamento !== 'repeatable read') motivos.push('isolamento não é repeatable read (' + s1.isolamento + ' / ' + s2.isolamento + ')');
    if (s1.somente_leitura !== 'on' || s2.somente_leitura !== 'on') motivos.push('transaction_read_only não é on (' + s1.somente_leitura + ' / ' + s2.somente_leitura + ')');
    if (!Number.isInteger(s1.pid) || s1.pid !== s2.pid) motivos.push('backends diferentes (' + s1.pid + ' / ' + s2.pid + '): não é a mesma sessão');
    if (typeof s1.agora !== 'string' || s1.agora === '' || s1.agora !== s2.agora) motivos.push('now() diferente (' + s1.agora + ' / ' + s2.agora + '): não é a mesma transação');
    if (typeof s1.relogio !== 'number' || typeof s2.relogio !== 'number' || !(s2.relogio - s1.relogio >= 0.15)) motivos.push('o relógio não avançou ao menos 0,15 s entre as sondas (' + s1.relogio + ' / ' + s2.relogio + '): as duas sondas não rodaram em sequência com o sleep');
    return { ok: motivos.length === 0, motivos, pid: s1.pid, agora: s1.agora };
  }
  async function gateDeTransporte(sqlFn) {
    const resposta = await sqlFn('gate de transporte', secoesDoEnvelope().gate);
    const r = avaliarSondas(resposta);
    if (!r.ok) {
      throw new Error('GATE DE TRANSPORTE REPROVADO (' + r.motivos.join('; ') + '). O envelope NÃO roda: a API não se comportou como transação única de sessão. Nada foi aplicado.');
    }
    console.log('GATE DE TRANSPORTE OK: repeatable read, read only, mesmo backend (pid ' + r.pid + '), now() igual nas duas sondas (' + r.agora + '), relógio avançou.');
    try {
      const reg = linhasDaResposta(await sqlFn('registro do gate', 'SELECT pg_backend_pid() AS pid, txid_current_if_assigned()::text AS txid;'));
      console.log('REGISTRO (não decide nada): segunda requisição, pid=' + (reg[0] && reg[0].pid) + ' txid=' + (reg[0] && reg[0].txid));
    } catch (e) {
      console.log('REGISTRO (não decide nada): indisponível (' + String(e.message).slice(0, 120) + ')');
    }
  }
  function linhasDaResposta(texto) {
    try {
      const l = JSON.parse(texto);
      return Array.isArray(l) ? l.flat() : [];
    } catch (e) {
      return [];
    }
  }
  function imprimirFp(arquivo, texto) {
    const linhas = linhasDaResposta(texto);
    if (linhas.length === 0) {
      console.log('FP ' + arquivo + ': a API não devolveu as linhas da impressão digital; a recusa por divergência continua valendo (o COMMIT só acontece com FP igual).');
      return;
    }
    const medidas = linhas.filter((l) => l.resultado !== 'tabela_nova');
    for (const l of medidas) {
      console.log('FP_ANTES  ' + arquivo + ' ' + l.tabela + ' linhas=' + l.linhas_antes + ' md5=' + l.md5_antes);
    }
    for (const l of medidas) {
      console.log('FP_DEPOIS ' + arquivo + ' ' + l.tabela + ' linhas=' + l.linhas_depois + ' md5=' + l.md5_depois + ' colunas_novas=' + l.colunas_novas + ' defaults_alterados=' + l.defaults_alterados + ' ' + l.resultado);
    }
    for (const l of linhas.filter((x) => x.resultado === 'tabela_nova')) {
      console.log('TABELA_NOVA (fora da comparação) ' + arquivo + ' ' + l.tabela + ' linhas=' + l.linhas_depois);
    }
  }
  // ENVELOPE_FIM

  // GUARDA DO LEDGER (achado migrations-1). Só o input permitir_reaplicar
  // com o texto exato 'true' libera; qualquer outro valor (vazio, TRUE,
  // sim) conta como false. A consulta é UM SELECT só de leitura, sem
  // transação, pelo mesmo caminho e segredo das outras consultas. Fecha
  // em caso de dúvida: HTTP ruim, erro de rede, timeout, resposta que
  // não é JSON, que não é lista ou cuja linha não tem version em texto
  // PARAM o run, porque 'não consegui ver o ledger' não é 'ledger vazio'.
  // A versão vem SÓ do nome do arquivo (14 dígitos, regex estrita), então
  // entra literal no SQL sem escape.
  const PERMITIR_REAPLICAR = process.env.PERMITIR_REAPLICAR === 'true';
  function versaoDoArquivo(arquivo) {
    const m = /^([0-9]{14})_/.exec(arquivo || '');
    return m ? m[1] : null;
  }
  async function versoesJaNoLedger(sqlFn, versoes) {
    const Q = String.fromCharCode(39);
    const consulta = 'SELECT version FROM supabase_migrations.schema_migrations WHERE version = ANY(ARRAY[' + versoes.map((v) => Q + v + Q).join(', ') + ']);';
    let texto;
    try {
      texto = await sqlFn('conferência do ledger', consulta);
    } catch (e) {
      throw new Error('FALHOU a conferência do ledger (' + String(e && e.message).slice(0, 300) + ') | Sem ver o ledger não há como saber se a versão já foi aplicada: nada foi aplicado e o run não segue.');
    }
    let linhas;
    try {
      linhas = JSON.parse(texto);
    } catch (e) {
      throw new Error('FALHOU a conferência do ledger: a resposta não é JSON. Nada foi aplicado e o run não segue.');
    }
    if (!Array.isArray(linhas)) {
      throw new Error('FALHOU a conferência do ledger: a resposta não é uma lista de linhas. Nada foi aplicado e o run não segue.');
    }
    const achadas = new Set();
    for (const l of linhas.flat()) {
      if (!l || typeof l !== 'object' || Array.isArray(l) || typeof l.version !== 'string') {
        throw new Error('FALHOU a conferência do ledger: linha sem version em texto. Nada foi aplicado e o run não segue.');
      }
      achadas.add(l.version);
    }
    return versoes.filter((v) => achadas.has(v));
  }

  const NOME_MIGRATION = /^[0-9]{14}_[a-z0-9_-]+\.sql$/;
  const NOME_ROLLBACK = /^rollback-manual-[0-9]{14}_[a-z0-9_-]+\.sql$/;

  (async () => {
    const arquivos = process.env.MIGRACOES.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Tudo é validado ANTES de qualquer chamada de rede: nome,
    // mistura, existência e o corpo (a lista inteira passa, ou nada
    // sai deste computador).
    for (const arquivo of arquivos) {
      if (!NOME_MIGRATION.test(arquivo) && !NOME_ROLLBACK.test(arquivo)) {
        throw new Error('RECUSADO (nome fora do padrão): ' + arquivo);
      }
    }
    const rollbacks = arquivos.filter((a) => NOME_ROLLBACK.test(a));
    if (rollbacks.length > 0 && rollbacks.length !== arquivos.length) {
      throw new Error('RECUSADO (lista mista: migration e rollback-manual no mesmo dispatch — rode um de cada vez): ' + arquivos.join(', '));
    }
    // FAIXA HISTÓRICA (06/10/2026): as 7 migrations 20261160..20261166 e os
    // rollback-manual delas JÁ ESTÃO VIVAS no banco da CAF (só o registro
    // no ledger falta) e reaplicá-las é regressivo e destrutivo: a 63 faz
    // DROP FUNCTION e recria o corpo antigo; a 62 e a 65 devolvem corpo
    // velho; a 66 apaga duplicados do cache e faz ADD CONSTRAINT/CREATE
    // INDEX/CREATE TRIGGER sem IF NOT EXISTS. O alvo loja e o alvo
    // ikcous-publicada são o MESMO banco (a CAF): a recusa vale nos
    // dois, e também na savy (loja cliente real, que já tem as 7 no
    // banco e no ledger: reaplicar a 62, 63 ou 64 troca o corpo pelo
    // anterior à 20261199, sem a trava de admin atual). Vale antes de
    // qualquer requisição. Lojas novas e de teste seguem livres.
    if (projeto === 'ikcous-publicada' || projeto === 'loja' || projeto === 'savy') {
      for (const arquivo of arquivos) {
        if (/^(rollback-manual-)?2026116[0-6][0-9]{6}_/.test(arquivo)) {
          throw new Error('RECUSADO (faixa histórica: só prova 9a + backfill 60-66; a faixa 20261160..20261166 nunca se reaplica nem se desfaz no banco da CAF): ' + arquivo);
        }
      }
    }
    // A mesma versão duas vezes na lista (o mesmo arquivo repetido, ou
    // dois arquivos com os 14 dígitos iguais): o primeiro apply a
    // registra e o segundo seria uma reaplicação. Antes da rede.
    if (rollbacks.length === 0 && !PERMITIR_REAPLICAR) {
      const vistas = new Set();
      for (const arquivo of arquivos) {
        const v = versaoDoArquivo(arquivo);
        if (vistas.has(v)) {
          throw new Error('RECUSADO (versão repetida na lista: o segundo apply seria uma reaplicação; se for de propósito, rode com permitir_reaplicar=true): ' + arquivo);
        }
        vistas.add(v);
      }
    }
    const corpos = {};
    for (const arquivo of arquivos) {
      const caminho = 'supabase/migrations/' + arquivo;
      if (!fs.existsSync(caminho)) throw new Error('NÃO EXISTE: ' + caminho);
      corpos[arquivo] = fs.readFileSync(caminho, 'utf8');
      conferirCorpo(arquivo, corpos[arquivo]);
    }

    // 0. GATE DE TRANSPORTE (só leitura) — antes de qualquer outra
    // chamada ao banco, em todo dispatch. Com migracoes vazio é o
    // preflight autorizado; reprovado, nada mais roda.
    await gateDeTransporte(sql);

    // 0b. GUARDA DO LEDGER (só leitura) — antes do fingerprint, da prova
    // e de QUALQUER apply. Só para lista de migrations (o rollback-manual
    // precisa da linha no ledger, para apagá-la) e só com arquivo na lista.
    // Qualquer versão já registrada recusa a lista INTEIRA: nada é aplicado.
    if (arquivos.length > 0 && rollbacks.length === 0) {
      const registradas = await versoesJaNoLedger(sql, arquivos.map(versaoDoArquivo));
      if (registradas.length > 0) {
        const quais = arquivos.filter((a) => registradas.includes(versaoDoArquivo(a)));
        if (!PERMITIR_REAPLICAR) {
          throw new Error('RECUSADO (versão já aplicada nesta loja; reaplicar pode desfazer correção mais nova): ' + quais.join(', ') + ' | Nada foi aplicado. Para reaplicar DE PROPÓSITO, rode de novo com permitir_reaplicar=true.');
        }
        console.log('REAPLICAÇÃO DELIBERADA (permitir_reaplicar=true): já estão no ledger desta loja e serão aplicadas de novo: ' + quais.join(', '));
      }
    }

    // TRAVA_DO_BANCO_INICIO — a contagem inicial da CERCA DA LISTA (ver
    // abrirCercaDaLista): uma leitura só, depois da guarda e antes do
    // fingerprint, de qualquer prova e de qualquer apply; vale para lista
    // de migration e de rollback-manual. Falhou, nada sai.
    if (arquivos.length > 0) await abrirCercaDaLista(sql, arquivos);
    // TRAVA_DO_BANCO_FIM

    // 1. Fingerprint — antes de qualquer DDL.
    const fp = await sql('fingerprint', `select
        (select count(*)::int from marketplace_orders) as pedidos,
        (select count(*)::int from marketplace_orders where status='cancelled') as cancelados`);
    console.log('FINGERPRINT (pedidos, cancelados):', fp);

    for (const arquivo of arquivos) {
      const corpo = corpos[arquivo];

      // 2. PROVA: o arquivo inteiro dentro de BEGIN/ROLLBACK — o
      // mesmo que o CONTRIBUTING manda rodar à mão antes.
      console.log('=== PROVA (rollback no fim):', arquivo);
      // O registro do ledger entra na prova também: um schema_migrations
      // ausente ou sem permissão aparece AQUI (rollback), não no apply.
      const registro = registroNoLedger(arquivo);
      await provaDoArquivo(sql, arquivo, 'BEGIN;\n' + TRANCA_O_LEDGER + '\n' + corpo + '\n' + (registro ? registro + '\n' : '') + 'ROLLBACK;');

      // 3. APPLY de verdade, dentro do envelope (REPEATABLE READ +
      // impressão digital antes/depois + RAISE antes do COMMIT).
      console.log('=== APLICANDO (REPEATABLE READ + impressão digital):', arquivo);
      const resposta = await aplicarEnvelope(sql, arquivo, corpo);
      imprimirFp(arquivo, resposta);
      console.log('=== APLICADA:', arquivo);
      // TRAVA_DO_BANCO_INICIO — o que este arquivo COMMITOU no ledger entra
      // na conta que o próximo envelope da lista confere.
      avancarCercaDaLista(arquivo);
      // TRAVA_DO_BANCO_FIM

      // 4. Leitura FRESCA, fora do snapshot: mostra o que o cron e
      // o webhook mudaram nesse meio-tempo. Informativo, nunca falha.
      try {
        const agora = linhasDaResposta(await sql('leitura fresca', secoesDoEnvelope().fresca));
        console.log('ATIVIDADE CONCORRENTE (informativo, não é falha) depois de ' + arquivo + ':');
        for (const l of agora) console.log('  ' + l.tabela + ' linhas_agora=' + l.linhas_agora);
      } catch (e) {
        console.log('ATIVIDADE CONCORRENTE: leitura fresca indisponível (' + e.message.slice(0, 120) + ') — informativo, não é falha');
      }
    }

    // 4. VERIFICAÇÃO — só quando houve apply (sem migrations, as
    // funções novas ainda não existem e o run de fingerprint
    // falharia à toa).
    if (arquivos.length > 0) {
      const verificacao = await sql('verificação', `select
          has_function_privilege('authenticated', 'public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)', 'EXECUTE') as paged8,
          has_function_privilege('authenticated', 'public.get_admin_orders_cancelados_recentes(integer,integer,integer)', 'EXECUTE') as cancelados,
          has_function_privilege('authenticated', 'public.buscar_por_codigo_barras(text)', 'EXECUTE') as codigo,
          has_function_privilege('authenticated', coalesce(to_regprocedure('public.registrar_venda_presencial(jsonb,text,uuid,text,text,numeric,text,uuid,numeric)'), to_regprocedure('public.registrar_venda_presencial(jsonb,text,uuid,text,text,numeric,text,uuid)')), 'EXECUTE') as venda,
          exists (select 1 from information_schema.columns where table_name='marketplace_orders' and column_name='canal') as col_canal,
          exists (select 1 from information_schema.columns where table_name='produtos' and column_name='codigo_barras') as col_codigo`);
      console.log('VERIFICAÇÃO:', verificacao);
      const venda = linhasDaResposta(verificacao)[0]?.venda;
      if (venda === null || venda === undefined) throw new Error('VERIFICAÇÃO: função de venda presencial ausente (assinaturas de 8 e 9 argumentos).');
      if (venda !== true) throw new Error('VERIFICAÇÃO: função de venda presencial sem EXECUTE para authenticated.');
      // (A execução de fumaca das RPCs fica de fora DE PROPÓSITO: o
      // gate is_admin() delas nega o role postgres da API de
      // gestão — o RAISE é o próprio gate provando que a função
      // está instalada; quem executa como admin é o app.)
    }
    console.log('FIM: tudo aplicado e verificado.');
  })().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
  // CORPO_DO_APPLY_FIM
})(createRequire(path.join(process.cwd(), "[aplicar-migrations]")));
