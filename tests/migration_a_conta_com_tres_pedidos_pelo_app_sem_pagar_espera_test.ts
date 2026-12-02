// A CONTA COM 3 PEDIDOS PELO APP SEM PAGAR ESPERA 24 H: prova offline do par 20261704000000 + rollback.
// O COMPORTAMENTO (o limite, o que conta e o que nao conta, a janela, a data de liberacao em Brasilia, a corrida de duas conexoes,
// repetir o envio, reaplicar e rollback) e' provado em tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs, que
// so roda no Postgres efemero do CI. Aqui fica o que se prova so lendo o texto.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const nome =
  "20261704000000_a_conta_com_tres_pedidos_pelo_app_sem_pagar_espera.sql";
const ler = (rel: string) =>
  Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url)).replace(
    /\r/g,
    "",
  );
const sql = ler(`supabase/migrations/${nome}`);
const rb = ler(`supabase/migrations/rollback-manual-${nome}`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const semComentarios = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

const MARCA =
  "CREATE OR REPLACE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()";
function corpo(): string {
  assert.equal(sql.split(MARCA).length - 1, 1, "uma definicao so");
  const i = sql.indexOf(MARCA);
  const a = sql.indexOf("AS $function$", i) + "AS $function$".length;
  return sql.slice(a, sql.indexOf("$function$;", a));
}
const H = md5(corpo());

Deno.test("1704: fase 0 do db-prove-rollback aceita o par (nada de BEGIN/COMMIT de nivel superior; lock_timeout e statement_timeout)", () => {
  const r = avaliarFase0({
    sqlMigration: sql,
    sqlRollback: rb,
    temRollback: true,
  });
  assert.equal(r.recusado, false, JSON.stringify(r));
  assert.deepEqual(detectarTransacaoExplicita(removerRuido(sql)).achados, []);
  assert.deepEqual(detectarTransacaoExplicita(removerRuido(rb)).achados, []);
  for (const arquivo of [sql, rb]) {
    assert.ok(arquivo.includes("SET LOCAL lock_timeout = '5s';"));
    assert.ok(arquivo.includes("SET LOCAL statement_timeout = '30s';"));
  }
});

Deno.test("1704: o md5 do corpo e' o mesmo no pre-voo, na conferencia e no pre-voo do rollback; a ficha 257a, o canais e a prova viva o citam", () => {
  assert.equal(sql.split(`'${H}'`).length - 1, 2, "pre-voo e conferencia");
  assert.equal(rb.split(`'${H}'`).length - 1, 1, "pre-voo do rollback");
  const ficha = ler(
    "scripts/publicacao/consultas/257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado.sql",
  );
  assert.equal(ficha.split(`'${H}'`).length - 1, 1, "a 257a exige o md5");
  assert.ok(
    ler("scripts/frota/canais-de-backend.json").includes(H),
    "o canais cita o md5",
  );
  const viva = ler(
    "tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs",
  );
  assert.ok(
    viva.includes(`const H_FUNCAO = "${H}";`),
    "a prova viva fixa o mesmo md5 do corpo",
  );
});

Deno.test("1704: so objeto NOVO e so criacao: nenhum INSERT/UPDATE/DELETE/ALTER/DROP/TRUNCATE na ida, e o rollback so tira a funcao e o gatilho desta migration", () => {
  const ida = removerRuido(semComentarios(sql));
  // O corpo da funcao e os blocos DO podem ler, mas nenhum comando de escrita em dado ou em objeto velho.
  assert.ok(
    !/\b(INSERT\s+INTO|UPDATE\s+public|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE|DROP\s)/i.test(
      ida,
    ),
    "a ida escreve",
  );
  const volta = removerRuido(semComentarios(rb));
  const drops = [
    ...volta.matchAll(/\bDROP\s+(TRIGGER|FUNCTION)\s+IF EXISTS\s+([^;]+);/gi),
  ]
    .map((m) => `${m[1].toUpperCase()} ${m[2].replace(/\s+/g, " ").trim()}`)
    .sort();
  assert.deepEqual(drops, [
    "FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()",
    "TRIGGER tr_pedido_pelo_app_sem_pagar_tem_limite ON public.marketplace_orders",
  ]);
  assert.ok(
    !/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER)\b/i.test(
      volta.replace(/DO \$\w+\$[\s\S]*?END \$\w+\$;/g, ""),
    ),
    "o rollback escreve",
  );
  // A v23 e a v24 nao sao redefinidas.
  assert.ok(
    !ida
      .replace(/\s+/g, " ")
      .toUpperCase()
      .includes("FUNCTION PUBLIC.CREATE_MARKETPLACE_ORDER_V2"),
  );
});

Deno.test("1704: as constantes (3 pedidos, 24 horas), a regra do 'nunca pago', o lock por conta e o atalho da retentativa estao no corpo", () => {
  const g = corpo();
  assert.ok(g.includes("c_limite CONSTANT integer := 3;"));
  assert.ok(g.includes("c_janela_horas CONSTANT integer := 24;"));
  // Nunca foi pago: sem data de pagamento, sem recebimento da loja, e cada ramo nomeia o estado de nao pago.
  assert.ok(g.includes("AND o.paid_at IS NULL"));
  assert.ok(g.includes("AND o.pagamento_recebido_em IS NULL"));
  assert.ok(g.includes("o.payment_status IN ('expirado', 'recusado')"));
  assert.ok(
    g
      .replace(/\s+/g, " ")
      .includes(
        "OR (o.payment_status = 'aguardando' AND o.status = 'pending' AND o.expires_at < now() AND NOT COALESCE(o.gateway_payment_id LIKE 'verificando:%' OR (o.gateway_payment_id IS NOT NULL AND o.metodo_online IN ('credito', 'debito')), false))",
      ),
    "vencido sem varredura precisa da guarda de cartao vivo (mesma de expirar_pedidos_vencidos)",
  );
  // Cancelar conta so quando FOI A PROPRIA CLIENTE (o historico guarda quem mudou o status).
  assert.ok(
    g.includes("h.new_status = 'cancelled' AND h.created_by = o.user_id"),
  );
  // Lock por conta, antes da contagem; atalho do gemeo de idempotencia antes do lock.
  const iLock = g.indexOf("pg_advisory_xact_lock");
  const iCont = g.indexOf("FROM public.marketplace_orders o");
  const iAtalho = g.indexOf("NEW.idempotency_key IS NOT NULL");
  assert.ok(
    iAtalho > 0 && iAtalho < iLock && iLock < iCont,
    "ordem: atalho, lock, contagem",
  );
  assert.ok(g.includes("'pedido_pelo_app_sem_pagar:' || NEW.user_id::text"));
  // Hora em Brasilia, nao no fuso da sessao.
  assert.ok(g.includes("AT TIME ZONE 'America/Sao_Paulo'"));
});

Deno.test("1704: a frase de recusa e o DETAIL sao os que o front casa (recusaDoPedido.ts) e o gatilho so age no pedido pelo app", () => {
  const g = corpo();
  assert.ok(
    g.includes(
      "'Você já fez % pedidos pelo app nas últimas % horas que não chegaram a ser pagos, e cada um deixa as peças reservadas enquanto espera. Um novo pedido pelo app fica liberado em %. Se precisar antes, fale com a loja.'",
    ),
  );
  assert.ok(g.includes("USING ERRCODE = 'P0001'"));
  assert.ok(g.includes("DETAIL = 'pedido_pelo_app_limite_sem_pagar:"));
  assert.ok(
    sql.includes(
      "WHEN (NEW.canal IS DISTINCT FROM 'presencial' AND NEW.user_id IS NOT NULL\n        AND NEW.payment_status = 'aguardando' AND NEW.expires_at IS NOT NULL)",
    ),
  );
  assert.ok(sql.includes("BEFORE INSERT ON public.marketplace_orders"));
  assert.ok(
    !/AFTER|UPDATE OF/i.test(
      semComentarios(
        sql.slice(
          sql.indexOf("CREATE OR REPLACE TRIGGER"),
          sql.indexOf("EXECUTE FUNCTION"),
        ),
      ),
    ),
  );
  // Funcao do gatilho: SECURITY DEFINER com search_path fixo e sem EXECUTE para ninguem.
  assert.ok(
    sql.includes("SECURITY DEFINER\n SET search_path = public, pg_temp"),
  );
  assert.ok(
    sql.includes(
      "REVOKE ALL ON FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar() FROM PUBLIC, anon, authenticated, service_role;",
    ),
  );
  assert.ok(!/GRANT\s+EXECUTE/i.test(semComentarios(sql)));
});

Deno.test("1704: nenhum indice novo (o de user_id ja existe) e a migration nao cita migration que nao existe na fila", () => {
  for (const texto of [sql, rb]) {
    const um = semComentarios(texto).replace(/\s+/g, " ").toUpperCase();
    assert.ok(
      !um.includes("CREATE INDEX") && !um.includes("CREATE UNIQUE INDEX"),
    );
  }
  // Antecessoras citadas: so as que estao na base (1600, 1655, 1394 e 1681 sao so referencias de molde).
  for (const m of sql.matchAll(/2026\d{10}/g)) {
    const numero = m[0];
    if (numero === "20261704000000") continue;
    const existe = [
      ...Deno.readDirSync(new URL("../supabase/migrations/", import.meta.url)),
    ].some((e) => e.name.startsWith(numero));
    assert.ok(existe, `a migration cita ${numero}, que nao existe na arvore`);
  }
});

Deno.test("1704: o limite e do CARIMBO da v24 (aguardando + prazo), nunca do meio de pagamento (a v24 aceita cash/pix/card e baixa estoque igual)", () => {
  const codigo = semComentarios(sql);
  assert.ok(
    !/payment_method\s*(=|IS DISTINCT FROM)\s*'online'/i.test(codigo),
    "o meio 'online' nao pode mais filtrar",
  );
  const g = corpo();
  assert.ok(g.includes("o.expires_at IS NOT NULL"));
  assert.ok(g.includes("NEW.payment_status IS DISTINCT FROM 'aguardando'"));
  assert.ok(g.includes("OR NEW.expires_at IS NULL"));
  assert.ok(
    sql.includes(
      "AND NEW.payment_status = 'aguardando' AND NEW.expires_at IS NOT NULL)",
    ),
  );
});

Deno.test("1704: cartao possivelmente vivo em analise antifraude (>30 min) nao conta como abandonado (migration, 257m, pre-voo, 257a/257b e prova viva)", () => {
  const normEsp = (s: string) => s.replace(/\s+/g, " ");
  // 1) Corpo da funcao: espelha a guarda de cartao vivo de expirar_pedidos_vencidos (20261681000000:526-543).
  const guardaFn =
    "NOT COALESCE(o.gateway_payment_id LIKE 'verificando:%' OR (o.gateway_payment_id IS NOT NULL AND o.metodo_online IN ('credito', 'debito')), false)";
  assert.ok(
    normEsp(corpo()).includes(guardaFn),
    "a funcao tem de excluir cartao vivo (verificando:% ou gateway_payment_id + credito/debito)",
  );
  // 2) Consulta 257m: mesma definicao do gatilho (le as duas colunas e aplica a mesma guarda).
  const m257 = normEsp(
    ler(
      "scripts/publicacao/consultas/257m-medir-pedidos-pelo-app-sem-pagar-por-conta-90-dias.sql",
    ),
  );
  assert.ok(
    m257.includes("o.gateway_payment_id") && m257.includes("o.metodo_online"),
    "a 257m precisa selecionar gateway_payment_id e metodo_online",
  );
  const guarda257m =
    "NOT COALESCE(b.gateway_payment_id LIKE 'verificando:%' OR (b.gateway_payment_id IS NOT NULL AND b.metodo_online IN ('credito', 'debito')), false)";
  assert.ok(
    m257.includes(guarda257m),
    "a 257m precisa espelhar a mesma guarda de cartao vivo do gatilho",
  );
  // 3) Pre-voo e fichas 257a/257b conferem gateway_payment_id e metodo_online (text).
  for (const [rotulo, texto] of [
    ["migration", sql],
    [
      "257a",
      ler(
        "scripts/publicacao/consultas/257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado.sql",
      ),
    ],
    [
      "257b",
      ler(
        "scripts/publicacao/consultas/257b-antes-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-base-vigente.sql",
      ),
    ],
  ]) {
    assert.ok(
      texto.includes("('gateway_payment_id', 'text')") &&
        texto.includes("('metodo_online', 'text')"),
      `${rotulo}: precisa conferir gateway_payment_id e metodo_online`,
    );
  }
  // 4) Prova viva cobre cartao em analise antifraude / verificacao (NAO conta) e PIX expirado / cartao sem cobranca viva (CONTINUA contando).
  const viva = ler(
    "tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs",
  );
  for (const caso of [
    "cartao_credito_em_analise",
    "cartao_debito_em_analise",
    "cartao_em_verificacao",
    "pix_vencido_sem_varredura",
    "cartao_sem_cobranca_viva",
  ]) {
    assert.ok(viva.includes(`"${caso}"`), `prova viva sem caso ${caso}`);
  }
  // 5) Todo trecho `de` de mutante na prova viva casa exatamente 1 vez na migration (evita mutante quebrado no CI efemero).
  const blocoMut = viva.match(/const CASOS_DE_MUTANTE = \[([\s\S]*?)\n\];/);
  assert.ok(blocoMut, "CASOS_DE_MUTANTE nao encontrado na prova viva");
  const reMut = /\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")/g;
  let totalMut = 0;
  for (const m of blocoMut[1].matchAll(reMut)) {
    totalMut++;
    const de = JSON.parse(m[1]) as string;
    assert.equal(
      sql.split(de).length - 1,
      1,
      `mutante #${totalMut} nao casa exatamente 1 vez na migration: ${de}`,
    );
  }
  assert.equal(totalMut, 14, "esperados 14 mutantes em CASOS_DE_MUTANTE");
});

Deno.test("1704: ramo positivo da 257n roda incondicionalmente no efemero e 257n e' citada junto da 257m nas instrucoes pre-apply", () => {
  const viva = ler(
    "tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs",
  );
  assert.ok(
    viva.includes(
      "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS is_anonymous boolean DEFAULT false",
    ),
    "prova viva precisa garantir is_anonymous dentro da transacao descartavel",
  );
  assert.ok(
    !viva.includes("if (temColuna === 1)"),
    "ramo positivo da 257n nao pode ficar condicional em temColuna === 1",
  );
  const canais = ler("scripts/frota/canais-de-backend.json");
  assert.ok(
    canais.includes(
      "scripts/publicacao/consultas/257n-medir-login-anonimo-e-pedidos-de-conta-anonima.sql",
    ),
    "canais-de-backend.json precisa citar explicitamente a 257n junto da 257m",
  );
  const leiaMe = ler("tests/banco/LEIA-ME.md");
  assert.ok(
    leiaMe.includes("257n"),
    "tests/banco/LEIA-ME.md precisa citar 257n para o login anonimo",
  );
  assert.ok(
    !leiaMe.includes(
      "257m mede, sem dado pessoal, o pico por conta e o login anônimo",
    ),
    "LEIA-ME.md nao pode atribuir login anonimo a 257m",
  );
});
