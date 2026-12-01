/**
 * restauracao.mjs — de qual run anterior o job da frota restaura o diário e
 * o livro (01/12/2026, tarefa T6i da SPEC-T6-FROTA-NO-JOB-01-12, invariante
 * 10 e B2 do REDESENHO).
 *
 * POR QUE EXISTE: o job da frota (frota.yml) roda até 330 min e pode morrer.
 * A execução seguinte da MESMA versão continua de onde a anterior parou,
 * restaurando `diario.json`/`livro.json` do artefato que ela subiu. Escolher
 * o run errado custa caro dos dois lados: restaurar de um run velho esquece
 * um apply que rodou depois (INCERTO e FALHA_ANTERIOR somem, e o apply que
 * falhou repete sozinho); restaurar de um artefato que não é o do run
 * acredita num diário falso.
 *
 * O QUE ELE DEVOLVE (`escolherRestauracao(runs, artefatos, ctx)`, PURA):
 *   { estado: "RESTAURAR", runId, artefato: { id, nome }, fonteNoLivro,
 *     posteriores }
 *       o run desta versão MAIS NOVO com artefato válido (B2). `fonteNoLivro`
 *       é true só quando o run escolhido tem `run_attempt === 1`. Quando é
 *       false (re-run: a tentativa 1 subiu o artefato e houve tentativa 2+),
 *       o diário da tentativa 1 é restaurado — é ele que guarda FALHA_ANTERIOR
 *       e INCERTO (D-1) —, mas a T6j põe esse run FORA de runsDoLivro, e ele
 *       conta como apply sem loja pela regra (d) da T4: a dúvida "a tentativa
 *       2 fez algo depois do artefato?" fica do lado conservador;
 *   { estado: "DESCONFIADO", motivo: "SEM_ARTEFATO_VALIDO", posteriores }
 *       nenhum run anterior desta versão teve artefato válido;
 *   { estado: "RECUSA", motivo, detalhe }
 *       não dá para escolher com segurança (falha fechada).
 * `posteriores` = ids dos runs desta versão, já terminados, criados DEPOIS do
 * escolhido (todos, no DESCONFIADO), em ordem de criação. Eles ficam FORA de
 * runsDoLivro e por isso contam como apply sem loja definida (regra d da T4):
 * é a T6j que monta runsDoLivro e confere que nenhum deles entrou.
 *
 * AS ENTRADAS, na forma da API REST do GitHub (apiVersion 2022-11-28):
 *   runs       itens de GET repos/…/actions/workflows/frota.yml/runs (ou
 *              …/actions/runs): { id, path, event, head_branch, head_sha,
 *              status, run_attempt, created_at }. `path` pode vir com
 *              `@<ref>`, que se tira (como disparar.mjs). QUEM CHAMA lista
 *              os frota.yml SEM filtrar por ramo nem SHA: a checagem de
 *              "outro frota.yml ativo" só vê o que estiver na lista. O run
 *              atual tem de estar nela;
 *   artefatos  itens de GET repos/…/actions/artifacts (ou da lista de cada
 *              run): { id, name, expired, expires_at, workflow_run: { id,
 *              head_branch, head_sha } };
 *   ctx        { sha (40 hex minúsculo), base (o ramo), runIdAtual
 *              (GITHUB_RUN_ID), agoraMs }.
 *
 * AS REGRAS, na ordem (a primeira recusa vale):
 *   1. contexto e listas legíveis; frota.yml com id inteiro positivo, fora do
 *      espaço virtual do livro (2^52), sem repetição (LISTA_ILEGIVEL);
 *   2. o run atual está na lista (RUN_ATUAL_AUSENTE) e é desta versão
 *      (RUN_ATUAL_ALHEIO);
 *   3. nenhum OUTRO frota.yml — de qualquer ramo, SHA ou evento — com status
 *      diferente de `completed` (em andamento, na fila, status ausente ou
 *      estranho): OUTRO_FROTA_ATIVO;
 *   4. "desta versão" = path frota.yml, event workflow_dispatch, head_branch
 *      = base, head_sha = sha. O resto é ignorado (nem fonte, nem
 *      posterior). Data que não se lê num run desta versão = DATA_ILEGIVEL;
 *      created_at igual ao do run atual = EMPATE_DE_CRIACAO;
 *   5. fonte = run desta versão, criado ANTES do atual, com artefato válido
 *      (o da tentativa 1), seja qual for a tentativa em que o run está agora
 *      (invariante 10: "o artefato da tentativa 1 do run escolhido"; o re-run
 *      não muda created_at). O mais novo vence; empate de created_at dele com
 *      outro run desta versão = EMPATE_DE_CRIACAO (não dá para dizer quem é
 *      posterior); dois artefatos válidos para ele = ARTEFATO_DUPLICADO;
 *      `run_attempt` do escolhido que não é inteiro ≥ 1 (ausente, texto,
 *      zero) = TENTATIVA_ILEGIVEL — sem ele não se sabe `fonteNoLivro`, e
 *      ignorar o run perderia o diário dele. Num run sem artefato válido a
 *      tentativa não importa para a ESCOLHA (mas ver a guarda, regra 6);
 *   6. A GUARDA DO RE-RUN. Run desta versão, terminado, com `run_attempt`
 *      diferente de 1 e SEM artefato -t1 válido, que seja MAIS NOVO (created_at)
 *      que o run escolhido — ou qualquer um, se não há fonte nenhuma — =
 *      RECUSA RERUN_SEM_ARTEFATO (`detalhe` só com o id). `run_attempt`
 *      ilegível nas mesmas condições = RECUSA TENTATIVA_ILEGIVEL: não se
 *      descarta em silêncio um run que talvez tenha sido re-executado. Run
 *      MAIS VELHO que a fonte não interfere; run de outra versão é ignorado.
 *      POR QUÊ: a premissa "o GitHub mantém o artefato -t1 depois de um
 *      re-run" NÃO foi verificada — as fontes se contradizem (uma diz que o
 *      re-run completo apaga os artefatos anteriores, outra que só ficam os
 *      da última tentativa). Se o -t1 sumir, o diário que guarda
 *      FALHA_ANTERIOR/INCERTO (D-1) some junto, e sem a guarda o job
 *      restauraria de um run mais velho ou cairia em DESCONFIADO, e o apply
 *      que falhou repetiria sozinho, em silêncio. É falha fechada: o custo é
 *      aquele SHA ficar parado até um humano resolver, e é raro (exige um
 *      "Re-run" manual num run da versão). "DESCONFIADO" fica para a versão
 *      que de fato nunca rodou;
 *   7. artefato válido para o run R: nome EXATO `frota-<sha>-run<R>-t1`
 *      (tentativa 1; -t2 ou qualquer -tN com N > 1, sufixo, maiúscula, zero
 *      à esquerda = ignorado: a tentativa 2+ recusa na entrada pela D7 e não
 *      sobe nada; um -tN existir é anomalia, nunca fonte),
 *      `id` inteiro positivo, `expired === false`, `expires_at` legível e depois de `agoraMs`,
 *      `workflow_run.id === R` (ausente = ignorado) e, quando vierem,
 *      `workflow_run.head_sha`/`head_branch` iguais aos da versão.
 *
 * FRONTEIRA COM A T6j: aqui só o METADADO que a API dá. O conteúdo (os
 * hashes do `manifesto.json`, os nomes de arquivo, `trava.json` de fora) é
 * conferido pela T6j depois de baixar, e manifesto que não bate = RECUSA lá
 * — sem voltar aqui para pegar um run mais velho (por isso o resultado não
 * traz alternativas): artefato de run da base que não bate é anomalia para
 * humano, não "sem artefato".
 *
 * A MENSAGEM DE RECUSA só leva ids inteiros já validados: nunca um texto
 * vindo do GitHub (título, ramo, nome de artefato).
 *
 * Nada aqui lê rede, disco ou relógio: tudo chega pelos argumentos.
 */

export const CAMINHO_DO_FROTA = ".github/workflows/frota.yml";
const EVENTO = "workflow_dispatch";
const RE_SHA = /^[0-9a-f]{40}$/;
/** livro.mjs, ID_BASE_DO_LIVRO: um id dali nunca é de um run do GitHub. */
const ID_BASE_DO_LIVRO = 2 ** 52;

/** O nome que o job dá ao artefato da tentativa 1 (a T7 usa o mesmo). */
export const nomeDoArtefato = (sha, runId) => `frota-${sha}-run${runId}-t1`;

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const ehIdDeRun = (id) =>
  Number.isSafeInteger(id) && id > 0 && id < ID_BASE_DO_LIVRO;
const caminhoDo = (run) => String(run.path ?? "").replace(/@.*$/, "");
const instante = (v) =>
  typeof v === "string" && v !== "" ? Date.parse(v) : Number.NaN;
const recusa = (motivo, detalhe) => ({ estado: "RECUSA", motivo, detalhe });

function ehDestaVersao(run, ctx) {
  return (
    caminhoDo(run) === CAMINHO_DO_FROTA &&
    run.event === EVENTO &&
    run.head_branch === ctx.base &&
    run.head_sha === ctx.sha
  );
}

function artefatoValido(art, runId, ctx) {
  if (art.name !== nomeDoArtefato(ctx.sha, runId)) return false;
  if (!Number.isSafeInteger(art.id) || art.id <= 0) return false;
  if (art.expired !== false) return false;
  const expira = instante(art.expires_at);
  if (!Number.isFinite(expira) || expira <= ctx.agoraMs) return false;
  const wr = art.workflow_run;
  if (!ehObjeto(wr) || wr.id !== runId) return false;
  if (wr.head_sha != null && wr.head_sha !== ctx.sha) return false;
  if (wr.head_branch != null && wr.head_branch !== ctx.base) return false;
  return true;
}

function contextoValido(ctx) {
  return (
    ehObjeto(ctx) &&
    typeof ctx.sha === "string" &&
    RE_SHA.test(ctx.sha) &&
    typeof ctx.base === "string" &&
    ctx.base !== "" &&
    ehIdDeRun(ctx.runIdAtual) &&
    Number.isFinite(ctx.agoraMs)
  );
}

/**
 * Escolhe o run de onde restaurar. Pura: não muda as listas e não lê nada
 * além dos argumentos.
 */
export function escolherRestauracao(runs, artefatos, ctx) {
  if (!contextoValido(ctx))
    return recusa(
      "CONTEXTO_INVALIDO",
      "sha, base, runIdAtual ou agoraMs torto",
    );
  if (!Array.isArray(runs) || !Array.isArray(artefatos))
    return recusa(
      "LISTA_ILEGIVEL",
      "a lista de runs ou de artefatos não é lista",
    );
  if (!runs.every(ehObjeto) || !artefatos.every(ehObjeto))
    return recusa("LISTA_ILEGIVEL", "item da lista que não é objeto");

  // 1. os frota.yml: id legível e sem repetição
  const frotas = runs.filter((r) => caminhoDo(r) === CAMINHO_DO_FROTA);
  const ids = new Set();
  for (const r of frotas) {
    if (!ehIdDeRun(r.id))
      return recusa(
        "LISTA_ILEGIVEL",
        "frota.yml com id que não é de run do GitHub",
      );
    if (ids.has(r.id))
      return recusa("LISTA_ILEGIVEL", `o run ${r.id} aparece duas vezes`);
    ids.add(r.id);
  }

  // 2. o run atual (procurado na lista toda: com outro path, é ALHEIO)
  const atual = runs.find((r) => r.id === ctx.runIdAtual);
  if (!atual)
    return recusa(
      "RUN_ATUAL_AUSENTE",
      `o run ${ctx.runIdAtual} não está na lista`,
    );
  if (!ehDestaVersao(atual, ctx))
    return recusa(
      "RUN_ATUAL_ALHEIO",
      `o run ${ctx.runIdAtual} não é desta versão`,
    );
  const criadoAtual = instante(atual.created_at);
  if (!Number.isFinite(criadoAtual))
    return recusa("DATA_ILEGIVEL", `o run ${atual.id} sem created_at legível`);

  // 3. nenhum outro frota.yml ativo, de qualquer versão
  const ativos = frotas.filter(
    (r) => r.id !== atual.id && r.status !== "completed",
  );
  if (ativos.length > 0)
    return recusa(
      "OUTRO_FROTA_ATIVO",
      `frota.yml em andamento ou na fila: ${ativos.map((r) => r.id).join(", ")}`,
    );

  // 4. os runs desta versão, com a data lida
  const daVersao = [];
  for (const r of frotas) {
    if (r.id === atual.id || !ehDestaVersao(r, ctx)) continue;
    const criado = instante(r.created_at);
    if (!Number.isFinite(criado))
      return recusa("DATA_ILEGIVEL", `o run ${r.id} sem created_at legível`);
    if (criado === criadoAtual)
      return recusa(
        "EMPATE_DE_CRIACAO",
        `o run ${r.id} foi criado no mesmo instante que o atual`,
      );
    daVersao.push({ id: r.id, criado, tentativa: r.run_attempt });
  }
  // mais velho primeiro; o id só desempata a ordem da saída
  daVersao.sort((a, b) => a.criado - b.criado || a.id - b.id);

  // A GUARDA: dentre `lista`, o primeiro run terminado que NÃO é tentativa 1
  // (re-run, ou run_attempt ilegível) e não tem artefato -t1 válido. Devolve a
  // recusa, ou null. Ver "A GUARDA DO RE-RUN" no cabeçalho.
  const reRunSemArtefato = (lista) => {
    for (const o of lista) {
      if (o.tentativa === 1) continue;
      if (artefatos.some((a) => artefatoValido(a, o.id, ctx))) continue;
      return Number.isSafeInteger(o.tentativa) && o.tentativa > 1
        ? recusa(
            "RERUN_SEM_ARTEFATO",
            `o run ${o.id} foi re-executado e não tem o artefato da tentativa 1`,
          )
        : recusa(
            "TENTATIVA_ILEGIVEL",
            `o run ${o.id} sem run_attempt legível e sem artefato: não se sabe se houve re-run`,
          );
    }
    return null;
  };

  // 5. a fonte: o mais novo antes do atual com artefato válido (o da
  // tentativa 1), mesmo que o run tenha sido re-executado depois
  for (const r of [...daVersao].reverse()) {
    if (r.criado > criadoAtual) continue;
    const validos = artefatos.filter((a) => artefatoValido(a, r.id, ctx));
    if (validos.length === 0) continue;
    if (validos.length > 1)
      return recusa(
        "ARTEFATO_DUPLICADO",
        `o run ${r.id} tem ${validos.length} artefatos válidos`,
      );
    const empatado = daVersao.find(
      (o) => o.id !== r.id && o.criado === r.criado,
    );
    if (empatado)
      return recusa(
        "EMPATE_DE_CRIACAO",
        `os runs ${r.id} e ${empatado.id} foram criados no mesmo instante`,
      );
    if (!Number.isSafeInteger(r.tentativa) || r.tentativa < 1)
      return recusa(
        "TENTATIVA_ILEGIVEL",
        `o run ${r.id} sem run_attempt legível: não se sabe se houve re-run`,
      );
    const suspeito = reRunSemArtefato(
      daVersao.filter((o) => o.criado > r.criado),
    );
    if (suspeito) return suspeito;
    return {
      estado: "RESTAURAR",
      runId: r.id,
      artefato: { id: validos[0].id, nome: nomeDoArtefato(ctx.sha, r.id) },
      // re-run: o diário da tentativa 1 vem, mas o run fica FORA de
      // runsDoLivro e conta como apply sem loja (regra d)
      fonteNoLivro: r.tentativa === 1,
      posteriores: daVersao.filter((o) => o.criado > r.criado).map((o) => o.id),
    };
  }

  // sem fonte nenhuma: só é "versão que nunca rodou" se não há re-run suspeito
  const suspeito = reRunSemArtefato(daVersao);
  if (suspeito) return suspeito;
  return {
    estado: "DESCONFIADO",
    motivo: "SEM_ARTEFATO_VALIDO",
    posteriores: daVersao.map((o) => o.id),
  };
}
