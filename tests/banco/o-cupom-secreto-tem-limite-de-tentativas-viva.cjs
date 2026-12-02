"use strict";

/**
 * O cupom secreto tem limite de tentativas (20261702000000), provado num Postgres de verdade, só no clone do CI.
 *
 * O DEFEITO (caça de segurança de 02/12/2026, achado 2): validate_coupon_secure_v2(text, numeric) é executável pelo visitante sem conta e não tinha limite de
 * tentativas. O cupom de alcance 'codigo' não aparece na vitrine (o segredo é o código), e a resposta separava "inválido", "expirou" e "atingiu o limite de uso":
 * uma lista de palavras descobria os códigos, até os vencidos e os esgotados.
 *
 * O QUE ESTA PROVA MEDE (nenhuma edge function, nenhum e-mail e nenhum endpoint é tocado):
 *   DEFEITO      com o corpo da 20261405800000 (rollback-manual desta, dentro da transação), 200 tentativas erradas seguidas passam sem limite e vencido e esgotado
 *                dizem frases diferentes de "não existe";
 *   FRASE ÚNICA  para o cupom 'codigo', inexistente, desligado, vencido e esgotado respondem EXATAMENTE a mesma resposta; vitrine e exclusivo da própria conta
 *                mantêm as frases de antes; o exclusivo de outra conta continua igual a "não existe";
 *   TETO         60 erros na loja e 10 por conta em 10 min: o 61º (o 11º da conta) é bloqueado, e o bloqueio responde igual para o código que existe e o que não existe;
 *   ACERTO       quem acerta o código (válido, falta o mínimo, sem desconto, esgotado de quem já usou) não gasta o teto;
 *   NÃO TRAVA    vitrine e exclusivo da própria conta nunca contam nem são bloqueados;
 *   JANELA       o bloqueio expira (balde alinhado em 10 min, baldes antigos somem), e a conta que estoura não gasta a cota da loja;
 *   EXCEÇÃO      o esgotado de quem já fez pedido com o código mantém a frase do limite (a ajuda da vaga presa);
 *   PERMISSÃO    anon e authenticated executam a validação e só ela; as funções do contador e a tabela são do servidor; search_path e tabela temporária hostis não desviam;
 *   MIGRATION    pré-voo recusa corpo desconhecido, ACL aberta, tabela de outra forma e função nova com outro corpo (sem escrever nada); reaplicar 3x deixa o mesmo estado;
 *                rollback byte a byte (2x) devolve o defeito e tira as duas funções; o destrutivo exige a confirmação; dado antigo (cupons, pedidos, contadores) intacto;
 *                conferência sabotada derruba tudo; fichas 253a/253b com sabotagens e as fichas antigas aceitando o corpo novo; 14 mutantes;
 *   CORRIDA      duas conexões reais disputam a última vaga, e 10 conexões em tropel (200 tentativas) deixam passar EXATAMENTE 60.
 *
 * USO: só pelo rodar-isolado.cjs (clone próprio do banco efêmero já migrado).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- Caminhos de arquivos versionados; nao vem da rede. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");
const {
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");
const {
  O_CUPOM_SECRETO,
} = require("./o-cupom-secreto-tem-limite-de-tentativas-posterior.cjs");

const RAIZ = path.resolve(__dirname, "../..");
const MIGRACAO = O_CUPOM_SECRETO.nome;
const ROLLBACK = `rollback-manual-${MIGRACAO}`;
const DESTRUTIVO = `rollback-manual-destrutivo-${MIGRACAO}`;
const A = "253a-conferir-o-cupom-secreto-tem-limite-de-tentativas-aplicado";
const B = "253b-antes-o-cupom-secreto-tem-limite-de-tentativas-base-vigente";
const ler = (arquivo) => fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
const SQL_MIGRACAO = ler(`supabase/migrations/${MIGRACAO}`);
const SQL_ROLLBACK = ler(`supabase/migrations/${ROLLBACK}`);
const SQL_DESTRUTIVO = ler(`supabase/migrations/${DESTRUTIVO}`);
const sqlDe = (consulta) => ler(`scripts/publicacao/consultas/${consulta}.sql`);

// A ESPECIFICACAO (escrita aqui de proposito, nao lida do banco): o que a migration promete.
const TETO_DA_LOJA = 60;
const TETO_DA_CONTA = 10;
const GENERICA = "Cupom inválido ou expirado.";
const BLOQUEIO =
  "Muitas tentativas de cupom. Aguarde alguns minutos e tente de novo.";
const EXPIROU = "Este cupom expirou.";
const LIMITE = "Cupom atingiu o limite de uso.";
const SIG_VALIDA = "public.validate_coupon_secure_v2(text,numeric)";
const SIG_RESERVA = "public.cupom_secreto_reservar_tentativa(uuid)";
const SIG_DEVOLVE = "public.cupom_secreto_devolver_tentativa(uuid)";
const HASH_ANTERIOR = "98ccd81ae2e6440dd0c5378910736d0b";

let C;
const PROVAS = [];
const prova = (nome, corpo) => PROVAS.push({ nome, corpo });

async function emTransacao(fn) {
  await C.query("BEGIN");
  try {
    return await fn();
  } finally {
    await C.query("ROLLBACK");
  }
}

/** Tenta `fn` num SAVEPOINT; devolve {erro} (e volta o savepoint) ou {ok}. */
async function tentar(fn) {
  await C.query("SAVEPOINT tentativa");
  try {
    const ok = await fn();
    await C.query("RELEASE SAVEPOINT tentativa");
    return { ok };
  } catch (e) {
    await C.query("ROLLBACK TO SAVEPOINT tentativa");
    await C.query("RESET ROLE");
    return { erro: e };
  }
}

/** Define quem esta logado (auth.uid()) para o que roda como o dono da conexao. */
async function logar(uid, conexao = C) {
  await conexao.query("SELECT set_config('app.rpc.user_id', $1, true)", [
    uid ?? "",
  ]);
}

/** Troca o papel do Postgres (o SET ROLE do PostgREST) num savepoint que sempre volta. */
async function comoPapel(papel, uid, fn) {
  await C.query("SAVEPOINT papel");
  try {
    await logar(uid);
    await C.query("SET LOCAL row_security = on");
    await C.query(`SET LOCAL ROLE ${papel}`);
    return await fn();
  } finally {
    // O ROLLBACK TO desfaz o SET LOCAL ROLE; um RESET ROLE aqui falharia numa transacao abortada e esconderia o erro de verdade.
    await C.query("ROLLBACK TO SAVEPOINT papel");
    await C.query("RELEASE SAVEPOINT papel");
  }
}

const U_DONA = randomUUID();
const U_OUTRA = randomUUID();
const U_TERCEIRA = randomUUID();
let seq = 0;
const novoCodigo = (nome) => `T704${(seq += 1)}${nome}`;

async function contas() {
  await C.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
       ($1, $4, '{}'::jsonb), ($2, $5, '{}'::jsonb), ($3, $6, '{}'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      U_DONA,
      U_OUTRA,
      U_TERCEIRA,
      "dona704@cupom.teste",
      "outra704@cupom.teste",
      "terceira704@cupom.teste",
    ],
  );
  // cupom_clientes aponta para o perfil (o INSERT em profiles leva o papel a auth.users pelo gatilho de sincronia).
  await C.query(
    `INSERT INTO public.profiles (id, full_name, role) VALUES
       ($1, 'Dona do Exclusivo', 'customer'), ($2, 'Outra Cliente', 'customer'), ($3, 'Terceira Cliente', 'customer')
     ON CONFLICT (id) DO NOTHING`,
    [U_DONA, U_OUTRA, U_TERCEIRA],
  );
}

async function cupom(
  nome,
  {
    tipo = "percentage",
    valor = 10,
    min = null,
    limite = null,
    usos = 0,
    ate = null,
    ativo = true,
    alcance = "codigo",
    donos = [],
  } = {},
) {
  const codigo = novoCodigo(nome);
  const r = await C.query(
    `INSERT INTO public.coupons
       (code, type, value, min_purchase, usage_limit, usage_count, valid_until, active, alcance)
     VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9) RETURNING id`,
    [codigo, tipo, valor, min, limite, usos, ate, ativo, alcance],
  );
  for (const dono of donos)
    await C.query(
      "INSERT INTO public.cupom_clientes (coupon_id, user_id) VALUES ($1, $2)",
      [r.rows[0].id, dono],
    );
  return { id: r.rows[0].id, codigo };
}

const ONTEM = () => new Date(Date.now() - 86_400_000).toISOString();

async function pedidoComOCupom(uid, couponId) {
  const id = randomUUID();
  await C.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data, total, subtotal,
        payment_status, payment_method, canal, coupon_id)
     VALUES ($1, $2, 'Cliente Sintetico', '34900001704', '{}'::jsonb, 50, 50,
             'aguardando', 'cash', 'online', $3)`,
    [id, uid, couponId],
  );
  return id;
}

async function validar(codigo, subtotal = 100, conexao = C) {
  return (
    await conexao.query(
      "SELECT public.validate_coupon_secure_v2($1, $2) AS r",
      [codigo, subtotal],
    )
  ).rows[0].r;
}
const frase = (r) => r.error_message;

async function limparContadores() {
  await C.query("DELETE FROM public.cupom_tentativas_contadores");
}
const contador = async (chave) =>
  Number(
    (
      await C.query(
        "SELECT coalesce(sum(n), 0) AS n FROM public.cupom_tentativas_contadores WHERE chave = $1",
        [chave],
      )
    ).rows[0].n,
  );
const hashVivo = async (assinatura) =>
  (
    await C.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [assinatura],
    )
  ).rows[0]?.h ?? null;

/** Um retrato dos objetos: atributos, ACL, comentario e corpo (menos o OID, que o CREATE OR REPLACE mantem) e a forma da tabela. */
async function retrato() {
  const { rows } = await C.query(
    `SELECT a AS sig, coalesce(md5(replace(p.prosrc, chr(13), '')), 'AUSENTE') AS corpo,
            coalesce(md5((to_jsonb(p) - 'prosrc' - 'oid')::text), 'AUSENTE') AS atributos,
            coalesce(md5(obj_description(p.oid, 'pg_proc')), 'SEM COMENTARIO') AS comentario
       FROM unnest($1::text[]) AS a
       LEFT JOIN pg_proc p ON p.oid = to_regprocedure(a)
      ORDER BY a`,
    [[SIG_VALIDA, SIG_RESERVA, SIG_DEVOLVE]],
  );
  const tabela = (
    await C.query(
      `SELECT coalesce((SELECT relrowsecurity::text || ':' || coalesce(relacl::text, 'padrao') || ':' || coalesce(obj_description(oid, 'pg_class'), '')
                          FROM pg_class WHERE oid = to_regclass('public.cupom_tentativas_contadores')), 'AUSENTE') AS t,
              coalesce((SELECT string_agg(indexdef, '|' ORDER BY indexname) FROM pg_indexes
                         WHERE schemaname = 'public' AND tablename = 'cupom_tentativas_contadores'), '') AS i`,
    )
  ).rows[0];
  return `${rows
    .map(
      (x) =>
        `${x.sig} corpo=${x.corpo} atributos=${x.atributos} comentario=${x.comentario}`,
    )
    .join("\n")}\ntabela=${tabela.t}\nindices=${tabela.i}`;
}
/** O dado que a migration NAO pode tocar: cupons, listas de exclusivos, pedidos e os contadores que ja existiam. */
async function retratoDosDados() {
  const { rows } = await C.query(
    `SELECT (SELECT coalesce(md5(string_agg(c::text, '|' ORDER BY c.id)), '') FROM public.coupons c) AS cupons,
            (SELECT coalesce(md5(string_agg(c::text, '|' ORDER BY c.coupon_id, c.user_id)), '') FROM public.cupom_clientes c) AS listas,
            (SELECT coalesce(md5(string_agg(o::text, '|' ORDER BY o.id)), '') FROM public.marketplace_orders o) AS pedidos`,
  );
  return JSON.stringify(rows[0]);
}
const retratoDosContadores = async () =>
  (
    await C.query(
      `SELECT coalesce(md5(string_agg(c::text, '|' ORDER BY c.chave, c.janela)), '') AS h
         FROM public.cupom_tentativas_contadores c`,
    )
  ).rows[0].h;

/** O mesmo SQL da migration sem os dois blocos de conferencia (para os mutantes: a conferencia reprovaria o sabotado antes de a prova medir). */
function semConferencias(sql) {
  return sql
    .replace(/DO \$preflight_20261702\$[\s\S]*?END \$preflight_20261702\$;/, "")
    .replace(/DO \$posvoo_20261702\$[\s\S]*?END \$posvoo_20261702\$;/, "");
}

// ── O que o conserto promete (o miolo que os mutantes tentam derrubar) ──────────────────────────────────────────

/** Um cenario completo, numa transacao aberta, com a loja zerada. */
async function cenario() {
  await contas();
  await limparContadores();
  const c = {
    valido: await cupom("VALIDO", { valor: 10 }),
    fixo: await cupom("FIXO", { tipo: "fixed", valor: 15 }),
    vencido: await cupom("VENCIDO", { ate: ONTEM() }),
    esgotado: await cupom("ESGOTADO", { limite: 5, usos: 5 }),
    inativo: await cupom("INATIVO", { ativo: false }),
    minimo: await cupom("MINIMO", { min: 500 }),
    zero: await cupom("ZERO", { valor: 0 }),
    vit: await cupom("VIT", { alcance: "vitrine" }),
    vitVencido: await cupom("VITVENC", { alcance: "vitrine", ate: ONTEM() }),
    vitEsgotado: await cupom("VITESGO", {
      alcance: "vitrine",
      limite: 3,
      usos: 3,
    }),
    exc: await cupom("EXC", { alcance: "exclusivo", donos: [U_DONA] }),
    excVencido: await cupom("EXCVENC", {
      alcance: "exclusivo",
      donos: [U_DONA],
      ate: ONTEM(),
    }),
    excEsgotado: await cupom("EXCESGO", {
      alcance: "exclusivo",
      donos: [U_DONA],
      limite: 2,
      usos: 2,
    }),
    inexistente: novoCodigo("NAOEXISTE"),
  };
  return c;
}

/** O codigo 'codigo' diz a MESMA coisa para nao existe, desligado, vencido e esgotado, e conta como erro. */
async function provarAFraseUnica() {
  const c = await cenario();
  await logar(null);
  const esperado = {
    is_valid: false,
    discount_value: 0,
    error_message: GENERICA,
  };
  for (const [nome, codigo] of [
    ["nao existe", c.inexistente],
    ["desligado", c.inativo.codigo],
    ["vencido", c.vencido.codigo],
    ["esgotado", c.esgotado.codigo],
  ]) {
    assert.deepEqual(
      await validar(codigo),
      esperado,
      `codigo ${nome}: a resposta tem de ser identica a "nao existe"`,
    );
  }
  assert.equal(
    await contador("loja"),
    4,
    "as quatro tentativas erradas gastaram o teto da loja",
  );
  // O exclusivo de OUTRA conta e de quem nao tem conta: igual a "nao existe", e conta.
  await logar(U_OUTRA);
  assert.deepEqual(await validar(c.exc.codigo), esperado, "exclusivo de outra");
  assert.deepEqual(
    await validar(c.excVencido.codigo),
    esperado,
    "exclusivo vencido de outra",
  );
  assert.equal(
    await contador("loja"),
    6,
    "o exclusivo de outra conta tambem conta como tentativa errada",
  );
  assert.equal(await contador(`conta:${U_OUTRA}`), 2);
}

/** Quem acerta (valido, minimo, sem desconto) nao gasta o teto, e o calculo do desconto e o de sempre. */
async function provarOAcerto() {
  const c = await cenario();
  await logar(null);
  const valido = await validar(c.valido.codigo, 200);
  assert.deepEqual(valido, {
    is_valid: true,
    discount_value: 20,
    error_message: "",
  });
  const fixo = await validar(c.fixo.codigo, 100);
  assert.deepEqual(fixo, {
    is_valid: true,
    discount_value: 15,
    error_message: "",
  });
  // maiuscula/minuscula: o mesmo cupom
  assert.equal(
    (await validar(c.valido.codigo.toLowerCase(), 100)).is_valid,
    true,
  );
  const minimo = await validar(c.minimo.codigo, 100);
  assert.equal(minimo.is_valid, false);
  assert.match(minimo.error_message, /^Faltam R\$ 400,00 em produtos/);
  const zero = await validar(c.zero.codigo, 100);
  assert.equal(zero.is_valid, false);
  assert.equal(
    zero.error_message,
    "Este cupom não dá desconto em uma compra deste valor.",
  );
  assert.equal(
    await contador("loja"),
    0,
    "quem acerta o codigo nao gasta o teto (a vaga e devolvida)",
  );
  for (let i = 0; i < 100; i += 1) await validar(c.valido.codigo, 100);
  assert.equal(
    await contador("loja"),
    0,
    "cem acertos seguidos continuam sem gastar nada",
  );
}

/** Vitrine e exclusivo da propria conta: as frases de antes, e nunca contam. */
async function provarAVitrineEOExclusivoDaPropriaConta() {
  const c = await cenario();
  await logar(U_DONA);
  assert.equal((await validar(c.vit.codigo, 100)).is_valid, true);
  assert.equal(frase(await validar(c.vitVencido.codigo)), EXPIROU);
  assert.equal(frase(await validar(c.vitEsgotado.codigo)), LIMITE);
  assert.equal((await validar(c.exc.codigo, 100)).is_valid, true);
  assert.equal(frase(await validar(c.excVencido.codigo)), EXPIROU);
  assert.equal(frase(await validar(c.excEsgotado.codigo)), LIMITE);
  assert.equal(
    await contador("loja"),
    0,
    "vitrine e exclusivo da propria conta nao contam",
  );
  assert.equal(await contador(`conta:${U_DONA}`), 0);
}

/** A fronteira da loja: 60 erros passam, o 61o e bloqueado, e o bloqueio nao distingue o que existe. */
async function provarOTetoDaLoja() {
  const c = await cenario();
  await logar(null);
  for (let i = 1; i <= TETO_DA_LOJA; i += 1) {
    assert.equal(
      frase(await validar(novoCodigo(`ERRO${i}`))),
      GENERICA,
      `tentativa errada ${i} ainda responde a frase de sempre`,
    );
  }
  const bloqueado = {
    is_valid: false,
    discount_value: 0,
    error_message: BLOQUEIO,
  };
  assert.deepEqual(
    await validar(novoCodigo("ERRO61")),
    bloqueado,
    "a 61a tentativa errada e bloqueada",
  );
  // O bloqueio vem ANTES de olhar a resposta: o codigo VALIDO tambem e bloqueado, com a mesma resposta.
  assert.deepEqual(
    await validar(c.valido.codigo, 200),
    bloqueado,
    "o codigo valido e bloqueado igual ao que nao existe",
  );
  assert.deepEqual(
    await validar(c.vencido.codigo),
    bloqueado,
    "o vencido tambem",
  );
  // Vitrine e exclusivo da propria conta seguem funcionando com a loja bloqueada.
  assert.equal(
    (await validar(c.vit.codigo, 100)).is_valid,
    true,
    "vitrine nao e bloqueada",
  );
  await logar(U_DONA);
  assert.equal(
    (await validar(c.exc.codigo, 100)).is_valid,
    true,
    "exclusivo da propria conta nao e bloqueado",
  );
  assert.equal(frase(await validar(c.vitVencido.codigo)), EXPIROU);
}

/** O teto por conta: 10 passam, o 11o e bloqueado; a conta que estoura nao gasta a cota da loja; outra conta e o visitante seguem. */
async function provarOTetoDaConta() {
  await cenario();
  await logar(U_DONA);
  for (let i = 1; i <= TETO_DA_CONTA; i += 1)
    assert.equal(frase(await validar(novoCodigo(`D${i}`))), GENERICA, `D${i}`);
  for (let i = 11; i <= 20; i += 1)
    assert.equal(
      frase(await validar(novoCodigo(`D${i}`))),
      BLOQUEIO,
      `a tentativa ${i} da mesma conta e bloqueada`,
    );
  assert.equal(
    await contador("loja"),
    TETO_DA_CONTA,
    "as tentativas BLOQUEADAS da conta nao gastam a cota da loja",
  );
  await logar(U_OUTRA);
  assert.equal(
    frase(await validar(novoCodigo("O1"))),
    GENERICA,
    "outra conta nao e afetada",
  );
  await logar(null);
  assert.equal(
    frase(await validar(novoCodigo("V1"))),
    GENERICA,
    "o visitante nao e afetado pela conta bloqueada",
  );
  assert.equal(await contador("loja"), TETO_DA_CONTA + 2);
}

/** A janela: o balde e alinhado em 10 min, o bloqueio expira com o tempo e os baldes velhos somem. */
async function provarAJanela() {
  const c = await cenario();
  await logar(null);
  for (let i = 1; i <= TETO_DA_LOJA; i += 1) await validar(novoCodigo(`J${i}`));
  assert.equal(frase(await validar(novoCodigo("J61"))), BLOQUEIO, "bloqueado");

  const { rows } = await C.query(
    `SELECT janela,
            janela = date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00') AS alinhada,
            janela <= now() AND janela > now() - INTERVAL '10 minutes' AS dentro
       FROM public.cupom_tentativas_contadores WHERE chave = 'loja'`,
  );
  assert.equal(rows.length, 1, "um balde so para a janela de agora");
  assert.equal(rows[0].alinhada, true, "o balde e alinhado em 10 minutos");
  assert.equal(
    rows[0].dentro,
    true,
    "o balde e o da janela de agora (nem no passado, nem no futuro)",
  );

  // O tempo passa: os baldes ficam 11 minutos mais velhos. A janela de agora comeca vazia.
  await C.query(
    "UPDATE public.cupom_tentativas_contadores SET janela = janela - INTERVAL '11 minutes'",
  );
  assert.equal(
    frase(await validar(novoCodigo("J62"))),
    GENERICA,
    "depois da janela o bloqueio expirou",
  );
  assert.equal(
    await contador("loja"),
    TETO_DA_LOJA + 2,
    "o balde velho (60 passaram + o 61o bloqueado) segue ate a limpeza e o de agora comeca em 1",
  );
  const agora = (
    await C.query(
      `SELECT n FROM public.cupom_tentativas_contadores
        WHERE chave = 'loja' AND janela > now() - INTERVAL '10 minutes'`,
    )
  ).rows[0].n;
  assert.equal(agora, 1, "a contagem da janela nova recomecou");
  assert.equal(
    (await validar(c.valido.codigo, 200)).is_valid,
    true,
    "e o cupom valido volta a funcionar",
  );

  // Limpeza: balde de 2 h some na proxima tentativa; o de 50 min (dentro de 1 h) fica.
  await C.query(
    `INSERT INTO public.cupom_tentativas_contadores (chave, janela, n) VALUES
       ('conta:antiga', date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00') - INTERVAL '2 hours', 5),
       ('conta:recente', date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00') - INTERVAL '50 minutes', 5)`,
  );
  await validar(novoCodigo("J63"));
  assert.equal(await contador("conta:antiga"), 0, "balde de 2 h limpo");
  assert.equal(await contador("conta:recente"), 5, "balde de 50 min fica");
}

/** A excecao: o esgotado de quem ja fez pedido com o codigo mantem a frase do limite, sem gastar o teto. */
async function provarAExcecaoDoPedidoAnterior() {
  const c = await cenario();
  await pedidoComOCupom(U_DONA, c.esgotado.id);
  await logar(U_DONA);
  assert.equal(
    frase(await validar(c.esgotado.codigo)),
    LIMITE,
    "quem ja usou o codigo continua vendo a frase do limite (a ajuda da vaga presa depende dela)",
  );
  assert.equal(await contador("loja"), 0, "e essa tentativa nao gasta o teto");
  await logar(U_OUTRA);
  assert.equal(
    frase(await validar(c.esgotado.codigo)),
    GENERICA,
    "outra conta, sem pedido com o codigo, ve a frase unica",
  );
  await logar(null);
  assert.equal(
    frase(await validar(c.esgotado.codigo)),
    GENERICA,
    "o visitante tambem",
  );
  // O pedido de uma conta nao libera o codigo para as outras, e pedido com OUTRO cupom nao libera este.
  await pedidoComOCupom(U_TERCEIRA, c.valido.id);
  await logar(U_TERCEIRA);
  assert.equal(
    frase(await validar(c.esgotado.codigo)),
    GENERICA,
    "pedido com outro cupom nao libera",
  );
}

async function provarOComportamento() {
  await provarAFraseUnica();
  await provarOAcerto();
  await provarAVitrineEOExclusivoDaPropriaConta();
  await provarOTetoDaLoja();
  await provarOTetoDaConta();
  await provarAJanela();
  await provarAExcecaoDoPedidoAnterior();
}

// ── As provas ────────────────────────────────────────────────────────────────────────────────────────────────────

prova(
  "DEFEITO (controle): com o corpo da 20261405800000, 200 erros passam sem limite e vencido/esgotado denunciam o codigo",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      await C.query(SQL_ROLLBACK);
      assert.equal(await hashVivo(SIG_VALIDA), HASH_ANTERIOR);
      await logar(null);
      for (let i = 0; i < 200; i += 1)
        assert.equal(frase(await validar(novoCodigo(`L${i}`))), GENERICA);
      assert.equal(
        frase(await validar(c.vencido.codigo)),
        EXPIROU,
        "o defeito: o vencido diz que existe",
      );
      assert.equal(
        frase(await validar(c.esgotado.codigo)),
        LIMITE,
        "o defeito: o esgotado diz que existe",
      );
      assert.equal(await contador("loja"), 0, "o defeito: ninguem conta nada");
    }),
);

prova(
  "FRASE UNICA: inexistente, desligado, vencido e esgotado dizem a mesma coisa",
  () => emTransacao(provarAFraseUnica),
);
prova(
  "ACERTO: quem acerta nao gasta o teto e o calculo do desconto e o de sempre",
  () => emTransacao(provarOAcerto),
);
prova(
  "NAO TRAVA: vitrine e exclusivo da propria conta mantem as frases e nao contam",
  () => emTransacao(provarAVitrineEOExclusivoDaPropriaConta),
);
prova(
  "TETO DA LOJA: 60 passam, o 61o e bloqueado, o codigo valido tambem; vitrine e exclusivo seguem",
  () => emTransacao(provarOTetoDaLoja),
);
prova(
  "TETO DA CONTA: 10 passam, o 11o e bloqueado sem gastar a cota da loja",
  () => emTransacao(provarOTetoDaConta),
);
prova(
  "JANELA: balde alinhado em 10 min, o bloqueio expira e os baldes velhos somem",
  () => emTransacao(provarAJanela),
);
prova(
  "EXCECAO: o esgotado de quem ja fez pedido com o codigo mantem a frase do limite",
  () => emTransacao(provarAExcecaoDoPedidoAnterior),
);

prova(
  "BORDA: entrada vazia, nula e gigante contam como erro e nao quebram a funcao",
  () =>
    emTransacao(async () => {
      await cenario();
      await logar(null);
      assert.equal(frase(await validar("")), GENERICA);
      assert.equal(frase(await validar(null)), GENERICA);
      assert.equal(frase(await validar("   ")), GENERICA);
      assert.equal(frase(await validar("X".repeat(100_000))), GENERICA);
      assert.equal(
        await contador("loja"),
        4,
        "as quatro entradas estranhas gastaram quatro vagas",
      );
    }),
);

prova(
  "CUPONS DESLIGADOS: com enable_coupons falso a recusa vem antes e nao gasta o teto",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      await C.query(
        `INSERT INTO public.store_config (id, enable_coupons) VALUES (1, false)
         ON CONFLICT (id) DO UPDATE SET enable_coupons = false`,
      );
      await logar(null);
      const r = await validar(c.valido.codigo, 200);
      assert.deepEqual(r, {
        is_valid: false,
        discount_value: 0,
        error_message: "Os cupons estão desativados nesta loja.",
      });
      assert.equal(await contador("loja"), 0, "nao gasta o teto");
    }),
);

prova(
  "PERMISSAO: anon e authenticated executam so a validacao; as funcoes do contador e a tabela sao do servidor",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      for (const [papel, uid] of [
        ["anon", null],
        ["authenticated", U_DONA],
      ]) {
        await comoPapel(papel, uid, async () => {
          assert.equal(
            (await validar(c.valido.codigo, 200)).is_valid,
            true,
            `${papel} executa a validacao`,
          );
        });
        for (const sql of [
          `SELECT ${SIG_RESERVA.replace("(uuid)", "")}(NULL::uuid)`,
          `SELECT ${SIG_DEVOLVE.replace("(uuid)", "")}(NULL::uuid)`,
          "SELECT * FROM public.cupom_tentativas_contadores",
          "INSERT INTO public.cupom_tentativas_contadores (chave, janela, n) VALUES ('x', now(), 1)",
          "UPDATE public.cupom_tentativas_contadores SET n = 0",
          "DELETE FROM public.cupom_tentativas_contadores",
          "TRUNCATE public.cupom_tentativas_contadores",
        ]) {
          const r = await tentar(() =>
            comoPapel(papel, uid, () => C.query(sql)),
          );
          assert.ok(r.erro, `${papel}: devia ser recusado: ${sql}`);
          assert.equal(r.erro.code, "42501", `${papel}: ${sql}`);
        }
      }
      // O servidor executa as duas funcoes.
      await comoPapel("service_role", null, async () => {
        assert.equal(
          (
            await C.query(
              `SELECT ${SIG_RESERVA.replace("(uuid)", "")}(NULL::uuid) AS r`,
            )
          ).rows[0].r,
          true,
        );
      });
      // ACL: nada para PUBLIC.
      const { rows } = await C.query(
        `SELECT p.oid::regprocedure::text AS f,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                       WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS publico
         FROM pg_proc p WHERE p.oid = ANY (ARRAY[to_regprocedure($1), to_regprocedure($2), to_regprocedure($3)])`,
        [SIG_VALIDA, SIG_RESERVA, SIG_DEVOLVE],
      );
      assert.equal(rows.length, 3);
      for (const r of rows)
        assert.equal(r.publico, false, `${r.f}: PUBLIC sem EXECUTE`);
    }),
);

prova(
  "PERMISSAO: search_path e tabelas temporarias hostis nao desviam a contagem nem o cupom",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      await C.query(
        "CREATE TEMP TABLE cupom_tentativas_contadores (chave text, janela timestamptz, n int)",
      );
      await C.query(
        "CREATE TEMP TABLE coupons (id uuid, code text, active boolean)",
      );
      await C.query("SET LOCAL search_path = pg_temp, pg_catalog");
      await logar(null);
      try {
        assert.equal((await validar(c.valido.codigo, 200)).is_valid, true);
        assert.equal(frase(await validar(novoCodigo("HOSTIL"))), GENERICA);
      } finally {
        await C.query("RESET search_path");
      }
      assert.equal(
        Number(
          (
            await C.query(
              "SELECT count(*) AS n FROM pg_temp.cupom_tentativas_contadores",
            )
          ).rows[0].n,
        ),
        0,
        "a tabela temporaria nao recebeu nada",
      );
      assert.equal(
        await contador("loja"),
        1,
        "a contagem foi para a tabela de verdade",
      );
    }),
);

prova(
  "COMO ANON (a porta do checkout): o limite vale pelo papel anon, que e como o app chama",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      await comoPapel("anon", null, async () => {
        for (let i = 1; i <= TETO_DA_LOJA; i += 1)
          assert.equal(frase(await validar(novoCodigo(`A${i}`))), GENERICA);
        assert.equal(frase(await validar(novoCodigo("A61"))), BLOQUEIO);
        assert.equal(frase(await validar(c.valido.codigo, 200)), BLOQUEIO);
        assert.equal((await validar(c.vit.codigo, 100)).is_valid, true);
      });
    }),
);

prova(
  "MIGRATION: sem BEGIN/COMMIT de nivel superior, e o detector de BEGIN; pega um sabotado",
  async () => {
    const topo = /^\s*(BEGIN|COMMIT)\s*;/im;
    for (const [nome, sql] of [
      ["a migration", SQL_MIGRACAO],
      ["o rollback", SQL_ROLLBACK],
      ["o destrutivo", SQL_DESTRUTIVO],
    ])
      assert.equal(topo.test(sql), false, `${nome} nao abre transacao`);
    assert.equal(
      topo.test(`BEGIN;\n${SQL_MIGRACAO}`),
      true,
      "controle: o detector pega o BEGIN;",
    );
  },
);

prova(
  "MIGRATION: o rollback devolve o corpo da 20261405800000 byte a byte (o arquivo dela e o rollback dizem a mesma coisa)",
  async () => {
    const anterior = ler(
      "supabase/migrations/20261405800000_o_cupom_que_nao_da_desconto_nao_vale.sql",
    );
    const def = (t) => {
      const i = t.indexOf(
        "CREATE OR REPLACE FUNCTION public.validate_coupon_secure_v2(",
      );
      return t.slice(i, t.indexOf("\n$$;", i) + 4);
    };
    assert.equal(def(SQL_ROLLBACK), def(anterior));
  },
);

prova(
  "MIGRATION: o pre-voo recusa corpo desconhecido, ACL aberta, tabela de outra forma e funcao nova com outro corpo, sem escrever nada",
  () =>
    emTransacao(async () => {
      const antes = await retrato();
      const recusas = [
        [
          "corpo desconhecido da validacao",
          `CREATE OR REPLACE FUNCTION public.validate_coupon_secure_v2(p_code text, p_subtotal numeric) RETURNS jsonb
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN NULL; END; $$`,
          /B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
        ],
        [
          "validacao aberta ao PUBLIC",
          `GRANT EXECUTE ON FUNCTION ${SIG_VALIDA} TO PUBLIC`,
          /B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
        ],
        [
          "validacao fechada ao anon",
          `REVOKE EXECUTE ON FUNCTION ${SIG_VALIDA} FROM anon`,
          /B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
        ],
        [
          "validacao com atributo diferente",
          `ALTER FUNCTION ${SIG_VALIDA} STABLE`,
          /B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
        ],
        [
          "tabela do contador com outra forma",
          "ALTER TABLE public.cupom_tentativas_contadores ADD COLUMN extra integer",
          /B1_BASELINE_DIVERGENT: public\.cupom_tentativas_contadores existe com outra forma/,
        ],
        [
          "funcao nova ja existente com outro corpo",
          `CREATE OR REPLACE FUNCTION ${SIG_RESERVA.replace("(uuid)", "")}(p_uid uuid) RETURNS boolean
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN true; END; $$`,
          /B1_BASELINE_DIVERGENT: public\.cupom_secreto_reservar_tentativa\(uuid\) .{1,3} existe com outro corpo/,
        ],
        [
          "faltam as listas de exclusivos",
          "ALTER TABLE public.cupom_clientes RENAME COLUMN user_id TO user_id_velho",
          /B1_BASELINE_DIVERGENT: falta a coluna public\.cupom_clientes\.user_id/,
        ],
      ];
      for (const [nome, sabotagem, esperado] of recusas) {
        await C.query("SAVEPOINT recusa");
        await C.query(sabotagem);
        const sabotado = await retrato();
        const r = await tentar(() => C.query(SQL_MIGRACAO));
        assert.ok(r.erro, `${nome}: o pre-voo tinha de recusar`);
        assert.match(r.erro.message, esperado, nome);
        assert.equal(
          await retrato(),
          sabotado,
          `${nome}: a recusa nao escreveu nada`,
        );
        await C.query("ROLLBACK TO SAVEPOINT recusa");
        assert.equal(await retrato(), antes, `${nome}: voltou ao que era`);
      }
    }),
);

prova(
  "MIGRATION: reaplicar 3x deixa o mesmo estado (corpo, atributos, ACL, comentarios, tabela) e nenhum dado muda",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      await pedidoComOCupom(U_DONA, c.esgotado.id);
      await C.query(
        "INSERT INTO public.cupom_tentativas_contadores (chave, janela, n) VALUES ('loja', date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00'), 37)",
      );
      const retratoAntes = await retrato();
      const dadosAntes = await retratoDosDados();
      const contadoresAntes = await retratoDosContadores();
      for (const rodada of [1, 2, 3]) {
        await C.query(SQL_MIGRACAO);
        assert.equal(
          await retrato(),
          retratoAntes,
          `reaplicar (${rodada}) deixa o mesmo retrato`,
        );
        assert.equal(
          await retratoDosDados(),
          dadosAntes,
          `reaplicar (${rodada}) nao toca cupom, lista nem pedido`,
        );
        assert.equal(
          await retratoDosContadores(),
          contadoresAntes,
          `reaplicar (${rodada}) preserva o contador que ja existia`,
        );
      }
      assert.equal(
        await contador("loja"),
        37,
        "o contador de antes continua contando",
      );
    }),
);

prova(
  "MIGRATION: rollback byte a byte (2x) devolve o defeito e tira as duas funcoes; reaplicar devolve o conserto; o dado nao muda",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      const velho = await pedidoComOCupom(U_DONA, c.esgotado.id);
      assert.ok(velho);
      await C.query(
        "INSERT INTO public.cupom_tentativas_contadores (chave, janela, n) VALUES ('conta:antiga', now(), 3)",
      );
      const dadosAntes = await retratoDosDados();
      const contadoresAntes = await retratoDosContadores();
      const retratoNovo = await retrato();

      for (const rodada of [1, 2]) {
        await C.query(SQL_ROLLBACK);
        assert.equal(
          await hashVivo(SIG_VALIDA),
          HASH_ANTERIOR,
          `rollback ${rodada}: a validacao voltou ao corpo da 20261405800000`,
        );
        assert.equal(
          await hashVivo(SIG_RESERVA),
          null,
          `rollback ${rodada}: a reserva saiu`,
        );
        assert.equal(
          await hashVivo(SIG_DEVOLVE),
          null,
          `rollback ${rodada}: a devolucao saiu`,
        );
        assert.equal(
          await retratoDosDados(),
          dadosAntes,
          `rollback ${rodada}: nenhum dado mudou`,
        );
        assert.equal(
          await retratoDosContadores(),
          contadoresAntes,
          `rollback ${rodada}: a tabela ficou com o que tinha`,
        );
      }
      // O defeito esta de volta: o vencido denuncia o codigo e nada conta.
      await logar(null);
      assert.equal(frase(await validar(c.vencido.codigo)), EXPIROU);

      // Aplicar de novo: nenhuma linha reescrita e a frase unica volta.
      const dadosDoDefeito = await retratoDosDados();
      await C.query(SQL_MIGRACAO);
      assert.equal(
        await retratoDosDados(),
        dadosDoDefeito,
        "aplicar nao reescreve dado",
      );
      assert.equal(
        await retratoDosContadores(),
        contadoresAntes,
        "aplicar preserva o contador",
      );
      assert.equal(frase(await validar(c.vencido.codigo)), GENERICA);
      assert.equal(
        await retrato(),
        retratoNovo,
        "o retrato depois de aplicar e o da arvore",
      );
    }),
);

prova(
  "MIGRATION: o rollback recusa corpo posterior desconhecido e funcao nova redefinida, sem escrever nada",
  () =>
    emTransacao(async () => {
      const antes = await retrato();
      for (const [nome, sabotagem, esperado] of [
        [
          "validacao redefinida depois",
          `CREATE OR REPLACE FUNCTION public.validate_coupon_secure_v2(p_code text, p_subtotal numeric) RETURNS jsonb
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN NULL; END; $$`,
          /B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
        ],
        [
          "devolucao redefinida",
          `CREATE OR REPLACE FUNCTION ${SIG_DEVOLVE.replace("(uuid)", "")}(p_uid uuid) RETURNS void
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN NULL; END; $$`,
          /B1_BASELINE_DIVERGENT: public\.cupom_secreto_devolver_tentativa\(uuid\) existe com outro corpo/,
        ],
        [
          "outra funcao ja cita a reserva",
          "CREATE FUNCTION public.t704_cita() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM public.cupom_secreto_reservar_tentativa(NULL); END; $$",
          /B1_BASELINE_DIVERGENT: .*t704_cita.* cita as funcoes desta migration/,
        ],
      ]) {
        await C.query("SAVEPOINT rb");
        await C.query(sabotagem);
        const sabotado = await retrato();
        const r = await tentar(() => C.query(SQL_ROLLBACK));
        assert.ok(r.erro, `${nome}: o rollback tinha de recusar`);
        assert.match(r.erro.message, esperado, nome);
        assert.equal(
          await retrato(),
          sabotado,
          `${nome}: a recusa nao escreveu nada`,
        );
        await C.query("ROLLBACK TO SAVEPOINT rb");
      }
      assert.equal(await retrato(), antes);
    }),
);

prova(
  "MIGRATION: o destrutivo exige a confirmacao, o rollback comum primeiro e so apaga a tabela do contador",
  () =>
    emTransacao(async () => {
      const c = await cenario();
      const dadosAntes = await retratoDosDados();
      assert.ok(c);
      // sem confirmacao
      let r = await tentar(() => C.query(SQL_DESTRUTIVO));
      assert.match(r.erro.message, /CUPOM_TENTATIVAS_SO_COM_O_DONO/);
      // com confirmacao mas com as funcoes ainda no ar
      await C.query(
        "SET LOCAL app.confirmo_apagar_cupom_tentativas = 'APAGAR'",
      );
      r = await tentar(() => C.query(SQL_DESTRUTIVO));
      assert.match(r.erro.message, /CUPOM_TENTATIVAS_ROLLBACK_COMUM_PRIMEIRO/);
      assert.ok((await contador("loja")) >= 0, "a tabela segue");
      await C.query(SQL_ROLLBACK);
      for (const rodada of [1, 2]) {
        await C.query(SQL_DESTRUTIVO);
        assert.equal(
          (
            await C.query(
              "SELECT to_regclass('public.cupom_tentativas_contadores') AS t",
            )
          ).rows[0].t,
          null,
          `destrutivo ${rodada}: a tabela saiu`,
        );
        assert.equal(
          await retratoDosDados(),
          dadosAntes,
          `destrutivo ${rodada}: nenhum cupom, lista ou pedido mudou`,
        );
      }
      // Reaplicar a migration recria tudo do zero, vazio.
      await C.query(SQL_MIGRACAO);
      assert.equal(await contador("loja"), 0, "tabela nova, vazia");
      await logar(null);
      assert.equal(frase(await validar(novoCodigo("DEPOIS"))), GENERICA);
      assert.equal(await contador("loja"), 1);
    }),
);

prova(
  "MIGRATION: a conferencia final sabotada derruba tudo (nada fica gravado)",
  () =>
    emTransacao(async () => {
      await C.query(SQL_ROLLBACK);
      await C.query(
        "SET LOCAL app.confirmo_apagar_cupom_tentativas = 'APAGAR'",
      );
      await C.query(SQL_DESTRUTIVO);
      const base = await retrato();
      const sabotada = SQL_MIGRACAO.replace(
        /IF v_hash IS DISTINCT FROM '[0-9a-f]{32}'\n/,
        "IF v_hash IS DISTINCT FROM '00000000000000000000000000000000'\n",
      );
      assert.notEqual(sabotada, SQL_MIGRACAO, "a sabotagem aplicou");
      const r = await tentar(() => C.query(sabotada));
      assert.ok(r.erro, "a conferencia final reprovou");
      assert.match(
        r.erro.message,
        /B2_POSTFLIGHT_FAILED: corpo, identidade, atributos ou ACL de validate_coupon_secure_v2 divergentes/,
      );
      assert.equal(
        await retrato(),
        base,
        "o savepoint desfez a tabela, as funcoes e o corpo escritos antes de a conferencia reprovar",
      );
      assert.equal(
        (
          await C.query(
            "SELECT to_regclass('public.cupom_tentativas_contadores') AS t",
          )
        ).rows[0].t,
        null,
        "nem a tabela ficou",
      );
    }),
);

prova(
  "FICHAS: 253a positiva com a migration, 253b positiva sem ela, cada sabotagem derruba exatamente a linha dela",
  () =>
    emTransacao(async () => {
      const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA));
      const ler2 = async (consulta) => {
        const { rows } = await C.query(sqlDe(consulta));
        assert.deepEqual(
          rows.map((x) => x.item).sort(),
          [...rol.get(consulta)].sort(),
          `${consulta}: rol fechado`,
        );
        return rows;
      };
      const reprovadas = async (consulta) =>
        (await ler2(consulta)).filter((x) => x.ok !== true).map((x) => x.item);

      assert.deepEqual(
        await reprovadas(A),
        [],
        "253a positiva com a migration no ar",
      );
      assert.equal(
        (await reprovadas(B)).length,
        5,
        "253b com a migration no ar: corpo da validacao, os 2 corpos novos, as funcoes e a tabela reprovam",
      );

      const [, valMd5, valAttr, resMd5, devMd5, duasAttr, tabela] = rol.get(A);
      const sabotagens = [
        [
          "corpo da validacao",
          `CREATE OR REPLACE FUNCTION ${SIG_VALIDA.replace("(text,numeric)", "")}(p_code text, p_subtotal numeric) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN NULL; END; $$`,
          [valMd5],
        ],
        [
          "validacao fechada ao anon",
          `REVOKE EXECUTE ON FUNCTION ${SIG_VALIDA} FROM anon`,
          [valAttr],
        ],
        [
          "validacao aberta ao PUBLIC",
          `GRANT EXECUTE ON FUNCTION ${SIG_VALIDA} TO PUBLIC`,
          [valAttr],
        ],
        [
          "corpo da reserva",
          `CREATE OR REPLACE FUNCTION ${SIG_RESERVA.replace("(uuid)", "")}(p_uid uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN true; END; $$`,
          [resMd5],
        ],
        [
          "devolucao aberta ao anon",
          `GRANT EXECUTE ON FUNCTION ${SIG_DEVOLVE} TO anon`,
          [duasAttr],
        ],
        ["reserva STABLE", `ALTER FUNCTION ${SIG_RESERVA} STABLE`, [duasAttr]],
        [
          "devolucao apagada",
          `DROP FUNCTION ${SIG_DEVOLVE}`,
          [devMd5, duasAttr],
        ],
        [
          "tabela sem RLS",
          "ALTER TABLE public.cupom_tentativas_contadores DISABLE ROW LEVEL SECURITY",
          [tabela],
        ],
        [
          "tabela aberta ao anon",
          "GRANT SELECT ON TABLE public.cupom_tentativas_contadores TO anon",
          [tabela],
        ],
        [
          "tabela aberta ao PUBLIC",
          "GRANT INSERT ON TABLE public.cupom_tentativas_contadores TO PUBLIC",
          [tabela],
        ],
        [
          "tabela com coluna a mais",
          "ALTER TABLE public.cupom_tentativas_contadores ADD COLUMN extra integer",
          [tabela],
        ],
      ];
      for (const [nome, sql, esperadas] of sabotagens) {
        await C.query("SAVEPOINT ficha");
        await C.query(sql);
        assert.deepEqual(
          (await reprovadas(A)).sort(),
          [...esperadas].sort(),
          `sabotagem "${nome}"`,
        );
        await C.query("ROLLBACK TO SAVEPOINT ficha");
      }

      await C.query(SQL_ROLLBACK);
      assert.equal(
        (await reprovadas(B)).length,
        1,
        "253b depois so do rollback comum: so a tabela (que fica) reprova",
      );
      await C.query(
        "SET LOCAL app.confirmo_apagar_cupom_tentativas = 'APAGAR'",
      );
      await C.query(SQL_DESTRUTIVO);
      assert.deepEqual(
        await reprovadas(B),
        [],
        "253b positiva sem a migration nem a tabela (a base vigente)",
      );
      assert.equal(
        (await reprovadas(A)).length,
        5,
        "253a sem a migration nem a tabela: reprova tudo o que ela cria",
      );
      await C.query(SQL_MIGRACAO);
      assert.deepEqual(
        await reprovadas(A),
        [],
        "253a positiva outra vez depois de reaplicar",
      );
    }),
);

prova(
  "FICHAS ANTIGAS: 10a, 15a, 115a e 160a seguem positivas com o corpo novo",
  () =>
    emTransacao(async () => {
      for (const consulta of [
        "10a-conferir-cupons-desligados-aplicado",
        "15a-conferir-cupons-do-checkout-aplicado",
        "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado",
        "160a-conferir-o-cupom-que-nao-da-desconto-aplicado",
      ]) {
        const { rows } = await C.query(sqlDe(consulta));
        assert.ok(rows.length > 0, consulta);
        assert.deepEqual(
          rows.filter((x) => x.ok !== true),
          [],
          consulta,
        );
      }
    }),
);

// ── Mutantes: cada sabotagem do SQL da migration tem de ser pega por uma prova de COMPORTAMENTO ──────────────

const DATA_FIXA =
  "date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00')";
const MUTANTES = [
  [
    "sem o contador (a reserva nunca e chamada)",
    "IF NOT public.cupom_secreto_reservar_tentativa(v_uid) THEN",
    "IF FALSE THEN",
  ],
  [
    "a reserva responde sempre verdadeiro",
    "RETURN v_n <= v_teto_da_loja;",
    "RETURN true;",
  ],
  [
    "sem a frase unica no vencido",
    "IF v_coupon.alcance = 'codigo' THEN\n            -- Mesma frase",
    "IF FALSE THEN\n            -- Mesma frase",
  ],
  [
    "sem a frase unica no esgotado",
    "IF v_coupon.alcance = 'codigo'\n           AND NOT (v_uid IS NOT NULL AND EXISTS (",
    "IF FALSE\n           AND NOT (v_uid IS NOT NULL AND EXISTS (",
  ],
  [
    "janela fixa no passado (nunca avanca)",
    DATA_FIXA,
    "TIMESTAMPTZ '2000-01-01 00:00:00+00'",
    true,
  ],
  ["janela infinita", DATA_FIXA, "TIMESTAMPTZ 'infinity'", true],
  [
    "teto da loja 600",
    "v_teto_da_loja CONSTANT integer := 60;",
    "v_teto_da_loja CONSTANT integer := 600;",
  ],
  [
    "teto da conta 100",
    "v_teto_por_conta CONSTANT integer := 10;",
    "v_teto_por_conta CONSTANT integer := 100;",
  ],
  [
    "o acerto gasta o teto (sem devolver)",
    "PERFORM public.cupom_secreto_devolver_tentativa(v_uid);",
    "NULL;",
  ],
  [
    "vitrine e exclusivo passam pelo teto",
    "v_secreto := v_inexistente OR COALESCE(v_coupon.alcance = 'codigo', FALSE);",
    "v_secreto := TRUE;",
  ],
  [
    "o bloqueio so pega quem erra (depois de olhar)",
    "IF v_secreto THEN\n        IF NOT public.cupom_secreto_reservar_tentativa(v_uid) THEN",
    "IF v_inexistente THEN\n        IF NOT public.cupom_secreto_reservar_tentativa(v_uid) THEN",
  ],
  [
    "o exclusivo de outra conta nao conta",
    "v_secreto := v_inexistente OR COALESCE(",
    "v_secreto := (v_coupon.id IS NULL) OR COALESCE(",
  ],
  [
    "sem a excecao de quem ja fez pedido",
    "AND NOT (v_uid IS NOT NULL AND EXISTS (",
    "AND NOT (FALSE AND EXISTS (",
  ],
  [
    "a conta nao tem teto proprio",
    "IF v_n > v_teto_por_conta THEN",
    "IF FALSE THEN",
  ],
  [
    "a limpeza apaga o balde de agora",
    "WHERE janela < v_janela - INTERVAL '1 hour';",
    "WHERE janela <= v_janela;",
  ],
];

for (const [nome, de, para, todas] of MUTANTES) {
  prova(`MUTANTE: ${nome}`, () =>
    emTransacao(async () => {
      const sabotado = semConferencias(SQL_MIGRACAO);
      const vezes = sabotado.split(de).length - 1;
      assert.ok(vezes >= 1, `o trecho a sabotar existe (${vezes}x)`);
      const mutante = todas
        ? sabotado.split(de).join(para)
        : sabotado.replace(de, para);
      assert.notEqual(mutante, sabotado, "a sabotagem aplicou");
      await C.query(mutante);
      const r = await tentar(provarOComportamento);
      assert.ok(
        r.erro,
        `o mutante "${nome}" SOBREVIVEU: a prova de comportamento nao o pegou`,
      );
      console.log(
        `  [mutante morto] ${nome} -> ${String(r.erro.message).split("\n")[0].slice(0, 110)}`,
      );
    }),
  );
}

prova(
  "CONTROLE DOS MUTANTES: a prova de comportamento passa no estado real (sem mutante)",
  () => emTransacao(provarOComportamento),
);

// ── Duas conexoes reais ───────────────────────────────────────────────────────────────────────────────────────

async function esperarAlinhamentoDaJanela() {
  // A janela e fixa de 10 min: nao deixa a prova de conexoes reais cruzar a fronteira no meio.
  const { rows } = await C.query(
    "SELECT extract(epoch FROM (now() - date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00'))) AS passou",
  );
  if (Number(rows[0].passou) > 594)
    await new Promise((r) => setTimeout(r, 8000));
}

prova(
  "CORRIDA: duas conexoes disputam a ultima vaga e so uma passa",
  async () => {
    const C2 = new Client({ connectionString: lerDatabaseUrlEfemera() });
    await C2.connect();
    try {
      await esperarAlinhamentoDaJanela();
      await limparContadores();
      await C.query(
        "INSERT INTO public.cupom_tentativas_contadores (chave, janela, n) VALUES ('loja', date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00'), $1)",
        [TETO_DA_LOJA - 1],
      );
      const pidDaB = (await C2.query("SELECT pg_backend_pid() AS pid")).rows[0]
        .pid;

      await C.query("BEGIN");
      const ganhou = await validar(novoCodigo("CORRIDA_A"), 100, C);
      assert.equal(frase(ganhou), GENERICA, "a 60a vaga e da primeira conexao");

      await C2.query("BEGIN");
      const segunda = validar(novoCodigo("CORRIDA_B"), 100, C2);
      let esperando = false;
      for (let i = 0; i < 50 && !esperando; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        const { rows } = await C.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [pidDaB],
        );
        esperando = rows[0]?.wait_event_type === "Lock";
      }
      assert.equal(
        esperando,
        true,
        "a segunda conexao espera a linha do contador (a corrida e real)",
      );
      await C.query("COMMIT");
      const perdeu = await segunda;
      await C2.query("COMMIT");
      assert.equal(
        frase(perdeu),
        BLOQUEIO,
        "a segunda, que viu 60 depois da espera, e bloqueada",
      );
      assert.equal(await contador("loja"), TETO_DA_LOJA + 1);
    } finally {
      await C2.query("ROLLBACK").catch(() => {});
      await C2.end().catch(() => {});
      await C.query("ROLLBACK").catch(() => {});
      await limparContadores();
    }
  },
);

prova(
  "TROPEL: 10 conexoes disparam 200 erros ao mesmo tempo e passam EXATAMENTE 60",
  async () => {
    const conexoes = [];
    try {
      await esperarAlinhamentoDaJanela();
      await limparContadores();
      for (let i = 0; i < 10; i += 1) {
        const k = new Client({ connectionString: lerDatabaseUrlEfemera() });
        await k.connect();
        conexoes.push(k);
      }
      const respostas = (
        await Promise.all(
          conexoes.map(async (k, i) => {
            const minhas = [];
            for (let j = 0; j < 20; j += 1)
              minhas.push(
                frase(await validar(novoCodigo(`T${i}_${j}`), 100, k)),
              );
            return minhas;
          }),
        )
      ).flat();
      assert.equal(respostas.length, 200);
      assert.equal(
        respostas.filter((f) => f === GENERICA).length,
        TETO_DA_LOJA,
        "passaram exatamente 60",
      );
      assert.equal(
        respostas.filter((f) => f === BLOQUEIO).length,
        200 - TETO_DA_LOJA,
        "os outros 140 foram bloqueados",
      );
      assert.equal(
        respostas.filter((f) => f !== GENERICA && f !== BLOQUEIO).length,
        0,
      );
    } finally {
      for (const k of conexoes) await k.end().catch(() => {});
      await limparContadores();
    }
  },
);

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_o_cupom_secreto_tem_limite_de_tentativas_viva",
    "execute somente via rodar-isolado.cjs",
  );
  C = new Client({ connectionString: url });
  await C.connect();
  let falhas = 0;
  try {
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo();
        console.log(`  ok  ${nome}`);
      } catch (e) {
        falhas += 1;
        console.error(
          `  FALHOU  ${nome}\n    ${String(e.message).split("\n").join("\n    ")}`,
        );
        await C.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await C.end();
  }
  if (falhas > 0)
    falhar(
      "FALHOU",
      `${falhas} de ${PROVAS.length} provas do cupom secreto falharam.`,
    );
  console.log(
    `[cupom-secreto-tem-limite] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
}

main().catch((e) => falhar("FALHOU", e.message));
