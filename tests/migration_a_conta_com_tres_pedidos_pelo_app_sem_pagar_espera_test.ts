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

Deno.test("1704: o md5 do corpo e' o mesmo no pre-voo, na conferencia e no pre-voo do rollback; a ficha 257a e o db-apply o citam", () => {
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
    g.includes(
      "OR (o.payment_status = 'aguardando' AND o.status = 'pending' AND o.expires_at < now())",
    ),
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
