/**
 * auto-resolucao.mjs — a decisão da D11 (SPEC-T6-FROTA-NO-JOB-01-12, tarefa
 * T6l): um apply INCERTO que veio de um job anterior (o runner morreu no meio)
 * se resolve SOZINHO só nos dois casos que a atomicidade do ledger decide. O
 * aplicar-migrations grava o ledger na MESMA transação das migrations, então
 * o apply ou entrou inteiro ou não entrou nada:
 *   - TODAS as versões do apply no ledger e a ficha "a" POSITIVA = "rodou";
 *   - NENHUMA versão do apply no ledger e a ficha "a" NEGATIVA = "nao-rodou".
 * Qualquer outra coisa é null e decide o humano (input `resolucoes`): ledger
 * parcial, ledger e ficha que se contradizem, ledger não lido ou de forma
 * desconhecida, ficha que não é POSITIVA nem NEGATIVA, lote vazio. Na dúvida,
 * null: esta função nunca inventa "rodou" nem "nao-rodou".
 *
 * AS FORMAS (as que já existem, nenhuma nova):
 *   ledger  { lido, versoes, doApply } — o `prova.ledger` de provaDoApply
 *           (orquestrar-release.mjs: `lido` e `doApply`, as versões do apply
 *           que o ledger da loja registra) mais `versoes`, as versões do apply
 *           (as do input `migracoes`, de onde o doApply é filtrado). Sem
 *           `versoes` não há o total, e "todas" não se afirma.
 *   ficha   o retorno de evidenciaDaProva (publicar-release.mjs):
 *           { ok, estado, motivo, run }.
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
 *   - a trava do apply presa no banco (pg_locks, chave (20261201,1); decisão
 *     da hub no REDESENHO da spec) antes de gravar "nao-rodou": isso é uma
 *     leitura, e esta função é pura.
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
export function decidirAutoResolucao(ledger, ficha) {
  if (ledger === null || typeof ledger !== "object" || Array.isArray(ledger))
    return null;
  if (ledger.lido !== true) return null;
  const doApply = versoesValidas(ledger.versoes);
  const noLedger = versoesValidas(ledger.doApply);
  if (!doApply || !noLedger || doApply.size === 0) return null;
  for (const v of noLedger) if (!doApply.has(v)) return null;
  const estado = estadoDaFicha(ficha);
  if (noLedger.size === doApply.size && estado === "POSITIVA") return "rodou";
  if (noLedger.size === 0 && estado === "NEGATIVA") return "nao-rodou";
  return null;
}
