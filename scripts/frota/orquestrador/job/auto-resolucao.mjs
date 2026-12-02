/**
 * auto-resolucao.mjs — a decisão da D11 (SPEC-T6-FROTA-NO-JOB-01-12, tarefa
 * T6l): um apply INCERTO que veio de um job anterior (o runner morreu no meio)
 * se resolve SOZINHO só nos dois casos que a atomicidade do ledger decide. A
 * atomicidade é POR ARQUIVO, não por apply: o aplicar-migrations.yml (:12)
 * roda cada arquivo numa transação própria, que grava a versão dele no
 * ledger junto com o corpo. Um apply de VÁRIOS arquivos pode, então, parar
 * no meio e deixar parte das versões no ledger — por isso parcial é null.
 *   - TODAS as versões do apply no ledger e a ficha "a" POSITIVA = "rodou";
 *   - NENHUMA versão do apply no ledger, a ficha "a" NEGATIVA E a trava do
 *     apply no banco lida e LIVRE = "nao-rodou".
 * Qualquer outra coisa é null e decide o humano (input `resolucoes`): ledger
 * parcial, ledger e ficha que se contradizem, ledger não lido ou de forma
 * desconhecida, ficha que não é POSITIVA nem NEGATIVA, lote vazio, e o
 * "nao-rodou" com a trava ocupada, não lida, ausente ou torta. Na dúvida,
 * null: esta função nunca inventa "rodou" nem "nao-rodou".
 *
 * A TRAVA (decisão da hub, 01/12/2026, REDESENHO da spec e revisão Opus da
 * T6l): o apply toma pg_try_advisory_xact_lock(20261201, 1) dentro da
 * transação de cada arquivo (aplicar-migrations.cjs, ramo da trava do
 * banco). O runner morto não mata a requisição já entregue ao Supabase: o
 * arquivo pode estar rodando AGORA, sem nada no ledger ainda (a versão só
 * aparece no COMMIT). Ledger vazio + NEGATIVA com a trava presa não prova
 * "não rodou"; prova só "ainda não terminou". Por isso o "nao-rodou" exige
 * a leitura, aqui e não em quem chama: sem ela, a resposta é null.
 * O "rodou" NÃO depende da trava: todas as versões no ledger são COMMITs
 * feitos (fato), e a ficha POSITIVA confirma o corpo. Trava ocupada, ausente
 * ou torta não muda o "rodou" — quem estiver segurando a trava agora é outro
 * apply, que a guarda do ledger (VERSAO_JA_REGISTRADA) e a T8 cuidam.
 *
 * AS FORMAS (as que já existem, nenhuma nova):
 *   ledger  { lido, versoes, doApply } — o `prova.ledger` de provaDoApply
 *           (orquestrar-release.mjs: `lido` e `doApply`, as versões do apply
 *           que o ledger da loja registra) mais `versoes`, as versões do apply
 *           (as do input `migracoes`, de onde o doApply é filtrado). Sem
 *           `versoes` não há o total, e "todas" não se afirma.
 *   ficha   o retorno de evidenciaDaProva (publicar-release.mjs):
 *           { ok, estado, motivo, run }.
 *   trava   { lida: true, livre: true|false } — a leitura do pg_locks da
 *           advisory (20261201,1) no banco da loja. Só `lida === true` e
 *           `livre === true`, exatamente esses valores, liberam o
 *           "nao-rodou".
 *
 * CONTRATO PARA A T6m (quem monta o ledger): `ledger.versoes` tem de ter o
 * MESMO tamanho que a lista de arquivos do input `migracoes`. O provaDoApply
 * tira as versões com `.map(RE_VERSAO_DO_ARQUIVO).filter(Boolean)`, que
 * DESCARTA em silêncio um nome fora do padrão: um apply de [A, x.sql] viraria
 * versoes [A], e A sozinho no ledger diria "todas". Tamanho diferente = não
 * montar o ledger (vai ao humano).
 *
 * REGRA ESTRITA DA VERSÃO: só 13 ou 14 dígitos ASCII, exatamente (a forma de
 * RE_VERSAO_DO_ARQUIVO e de versoesAplicadas, que já aparam). Nada se apara
 * nem se normaliza aqui: espaço, nome de arquivo, letra ou número no lugar de
 * texto quer dizer que a entrada não veio de quem a produz, e isso é forma
 * desconhecida (null). Versão repetida, em qualquer das listas, também é null
 * (o produtor nunca repete; contar elementos com repetição diria "todas"
 * sem ter todas), e versão no doApply que não é do apply é contradição.
 *
 * O QUE ESTA FUNÇÃO NÃO CONFERE (é de quem a chama, a T6m):
 *   - que a ficha é FRESCA, de um run criado depois do disparo: ela não
 *     conhece o disparo; a guarda é a do diário (resolverDisparo), que recusa
 *     a prova de antes do disparo;
 *   - a LEITURA do pg_locks: ela chega pronta em `trava` (esta função é
 *     pura); o que ela decide com a leitura está acima.
 *
 * Pura: não lê nada, não grava nada, não muda o que recebe.
 */

const RE_VERSAO = /^\d{13,14}$/;

/** A lista de versões, se for uma lista de versões válidas e sem repetição. */
function versoesValidas(lista) {
  if (!Array.isArray(lista)) return null;
  if (!lista.every((v) => typeof v === "string" && RE_VERSAO.test(v)))
    return null;
  const conjunto = new Set(lista);
  return conjunto.size === lista.length ? conjunto : null;
}

/** A ficha é POSITIVA ou NEGATIVA de verdade (estado, `ok` e o run batem)? */
function estadoDaFicha(ficha) {
  if (ficha === null || typeof ficha !== "object") return null;
  const run = ficha.run;
  if (run === null || typeof run !== "object") return null;
  if (!Number.isSafeInteger(run.databaseId) || run.databaseId <= 0) return null;
  if (!Number.isFinite(Date.parse(String(run.createdAt ?? "")))) return null;
  if (ficha.estado === "POSITIVA" && ficha.ok === true) return "POSITIVA";
  if (ficha.estado === "NEGATIVA" && ficha.ok === false) return "NEGATIVA";
  return null;
}

/**
 * → "rodou" | "nao-rodou" | null (decide o humano). Ver o cabeçalho.
 */
export function decidirAutoResolucao(ledger, ficha, trava) {
  if (ledger === null || typeof ledger !== "object" || Array.isArray(ledger))
    return null;
  if (ledger.lido !== true) return null;
  const doApply = versoesValidas(ledger.versoes);
  const noLedger = versoesValidas(ledger.doApply);
  if (!doApply || !noLedger || doApply.size === 0) return null;
  for (const v of noLedger) if (!doApply.has(v)) return null;
  const estado = estadoDaFicha(ficha);
  if (noLedger.size === doApply.size && estado === "POSITIVA") return "rodou";
  const travaLivre = trava?.lida === true && trava?.livre === true;
  if (noLedger.size === 0 && estado === "NEGATIVA" && travaLivre)
    return "nao-rodou";
  return null;
}
