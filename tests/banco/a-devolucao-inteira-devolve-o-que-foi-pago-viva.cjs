"use strict";

// Prova viva da 20261698000000 (só Postgres efêmero; roda ISOLADA, num clone, pelo rodar-isolado.cjs): a devolução do pedido INTEIRO
// com cupom e VÁRIAS linhas devolve o que a cliente pagou. Antes, o cupom era rateado linha por linha, cada uma arredondada uma vez,
// e a soma ficava um centavo abaixo (3 camisetas de R$ 59,90 com cupom de R$ 20,00: paga 159,70, a devolução gravava 159,69; 3 linhas
// de R$ 10,00 com cupom de R$ 2,00: paga 28,00, gravava 27,99), e o pedido seguia 'pago' com R$ 0,01 de saldo.
//
// O que ela mede (cada cenário numa transação desfeita, salvo a corrida, que grava num clone):
//   o defeito   o exemplo do brief (159,70 e 28,00) e 200 pedidos gerados (2 a 4 linhas, 1 a 3 unidades, cupom fixo ou em %): a devolução
//               inteira fecha NO CENTAVO no que foi pago pelos itens; a referência é uma conta independente do Postgres (BigInt);
//   não muda    uma linha só (3 x 50,00, cupom 2,00: 49,33 / 98,67 / 148,00), pedido sem cupom, dado que não bate (itens diferentes do
//               subtotal fica como era, 81,00), cupom que zera o pedido;
//   parcial     devolver parte das linhas ou das unidades NÃO fecha o centavo (106,46, não 106,47) e vale o proporcional de antes;
//   em partes   o pedido devolvido em três devoluções (cada uma concluída antes da seguinte): as duas primeiras valem o proporcional e a
//               ÚLTIMA fecha; a soma dos reembolsos é exatamente o pago e o saldo zera;
//   dupla       com uma devolução em andamento a segunda é recusada; recusada a primeira, a nova fecha (não conta o centavo duas vezes);
//               concluída a primeira, o que já voltou não volta de novo;
//   não veio    a unidade marcada "Não veio" não conta como devolvida: a devolução das outras linhas segue parcial, e a que a leva de
//               volta fecha o pedido;
//   fim a fim   concluída pelo valor que a ficha sugere (o do servidor), o reembolso é o pago inteiro e o saldo a estornar zera;
//   corrida     duas conexões pedindo a devolução inteira do MESMO pedido ao mesmo tempo: uma grava (fechada), a outra espera a trava do
//               pedido e é recusada ("em andamento"); nunca duas;
//   encerrada   a devolução inteira recusada, cancelada ou reprovada na inspeção não conta como devolvida: a nova de 2 das 3 linhas é
//               parcial (106,46), uma prova por nome da lista do "fecha o pedido";
//   brinde      o brinde de R$ 0,00 devolvido por último, com as linhas pagas arredondadas acima do cobrado (ajuste de -0,01), vale 0,00;
//   mutantes    sem o ajuste, sem a condição de cobrir tudo, sem a conferência dos itens contra o subtotal, sem a regra do "Não veio",
//               sem cada um dos três nomes da lista do "fecha o pedido" e sem o piso em zero do ajuste: cada um troca UM trecho do
//               corpo novo (alvo único) e o cenário correspondente tem de CAIR;
//   migration   pré-voo recusa corpo desconhecido (migration e rollback) sem escrever; reaplicar e repetir o rollback dão o mesmo estado;
//               o rollback devolve o corpo da 20261684000000 byte a byte, com os mesmos atributos e a mesma ACL, e o defeito volta;
//               devolução pedida ANTES da migration mantém o valor que gravou; conferência sabotada derruba a migration inteira.

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos do repositório (migration e rollback), nunca entrada externa. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");
const {
  desfazerALojaRegistraADevolucaoNaTransacao,
} = require("./a-loja-registra-a-devolucao-posterior.cjs");

const ARQUIVO = "20261698000000_a_devolucao_inteira_devolve_o_que_foi_pago.sql";
const ARQUIVO_ANTERIOR =
  "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql";
const ASSINATURA =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
const HASH_ANTERIOR = "c7909c6b766ba20c6ed681d46072e8c8";
const HASH_NOVO = "2419b89c75e56b081d99c5ed943a8aef";

const MIGRATIONS = path.join(__dirname, "..", "..", "supabase", "migrations");
const ler = (nome) =>
  fs.readFileSync(path.join(MIGRATIONS, nome), "utf8").replace(/\r\n/g, "\n");
const md5 = (texto) => crypto.createHash("md5").update(texto).digest("hex");
const MIGRATION = ler(ARQUIVO);
const ROLLBACK = ler(`rollback-manual-${ARQUIVO}`);

/** A definição inteira de solicitar_devolucao num texto (do CREATE ao `$$;`), a primeira que ele traz, e o corpo dela. */
function definicao(texto) {
  const ini = texto.indexOf(
    "CREATE OR REPLACE FUNCTION public.solicitar_devolucao(",
  );
  assert.ok(ini >= 0, "o texto não define solicitar_devolucao");
  const abre = texto.indexOf("AS $$", ini) + "AS $$".length;
  const fecha = texto.indexOf("$$;", abre);
  return { def: texto.slice(ini, fecha + 3), corpo: texto.slice(abre, fecha) };
}
const NOVA = definicao(MIGRATION);
const ANTERIOR = definicao(ler(ARQUIVO_ANTERIOR));
assert.equal(md5(NOVA.corpo), HASH_NOVO, "o arquivo da 1698 mudou de corpo");
assert.equal(md5(ANTERIOR.corpo), HASH_ANTERIOR, "o arquivo da 1684 mudou");
assert.equal(
  definicao(ROLLBACK).corpo,
  ANTERIOR.corpo,
  "o rollback tem de trazer o corpo da 1684 byte a byte",
);

const U_CLIENTE = "98111111-1111-4111-8111-111111111111";
const U_ADMIN = "98222222-2222-4222-8222-222222222222";
const P_CAMISA = "98aaaaaa-0000-4000-8000-000000000001";

// ---------------------------------------------------------------------------------------------------------------------------------
// Referência INDEPENDENTE do Postgres: tudo em centavos inteiros (BigInt), meio centavo para cima, como o round() do numeric.
// ---------------------------------------------------------------------------------------------------------------------------------
/** Valor, em centavos, das primeiras n unidades de uma linha: o proporcional ACUMULADO com o cupom (num/den em centavos). */
function acumuladoC(precoC, numC, denC, n) {
  const a = BigInt(precoC) * BigInt(numC) * BigInt(n);
  return Number((2n * a + BigInt(denC)) / (2n * BigInt(denC)));
}
const reais = (centavos) => (centavos / 100).toFixed(2);

async function logar(c, userId) {
  await c.query("SELECT set_config('app.rpc.user_id', $1, false)", [userId]);
}
async function valorUnico(c, sql, params = []) {
  const r = await c.query(sql, params);
  return r.rows[0][Object.keys(r.rows[0])[0]];
}
async function rpc(c, sql, params = []) {
  return (await c.query(sql, params)).rows[0].r;
}

/** Usuários, produto e configuração: gravados de verdade (o clone é descartado); os cenários só escrevem pedido, e desfazem. */
async function semear(c) {
  await c.query(
    "INSERT INTO public.store_config (id, origin_cep) VALUES (1, '38500-000') ON CONFLICT (id) DO NOTHING",
  );
  for (const [id, email, meta] of [
    [U_CLIENTE, "cliente@inteira.teste", "{}"],
    [U_ADMIN, "admin@inteira.teste", '{"role":"admin"}'],
  ]) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (id) DO NOTHING",
      [id, email, meta],
    );
  }
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin Inteira', 'admin') ON CONFLICT (id) DO NOTHING`,
    [U_ADMIN],
  );
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria)
     VALUES ($1, 'Camisa da Prova', 40.00, 1000, true, 'Camisas') ON CONFLICT (id) DO NOTHING`,
    [P_CAMISA],
  );
}

/**
 * Pedido ENTREGUE e pago pelo app. `linhas`: [{ precoC, qtd }] (centavos); o subtotal é a soma das linhas, salvo `subtotalC`
 * (dado legado que não bate); `cupomC`: desconto em centavos. Devolve o id do pedido e o id de cada linha.
 */
async function pedido(c, { linhas, cupomC = 0, freteC = 0, subtotalC }) {
  const soma = linhas.reduce((s, l) => s + l.precoC * l.qtd, 0);
  const sub = subtotalC ?? soma;
  const id = crypto.randomUUID();
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, discount, shipping, status, canal,
        payment_method, payment_status, paid_at, gateway_payment_id)
     VALUES ($1, $2, 'Cliente da Prova', '{"whatsapp":"5534999990000","shipping_option_id":"local-delivery"}'::jsonb,
             $3, $4, $5, $6, 'delivered', 'online', 'online', 'pago', now(), $7)`,
    [
      id,
      U_CLIENTE,
      reais(Math.max(sub - cupomC, 0) + freteC),
      reais(sub),
      reais(cupomC),
      reais(freteC),
      `ORD-1698-${id.slice(0, 8)}`,
    ],
  );
  const itens = [];
  for (const l of linhas) {
    const itemId = crypto.randomUUID();
    itens.push(itemId);
    await c.query(
      `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, $3, 'Camisa da Prova', $4, $5)`,
      [itemId, id, P_CAMISA, l.qtd, reais(l.precoC)],
    );
  }
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     VALUES ($1, 'shipping', 'delivered', now() - interval '2 days')`,
    [id],
  );
  return { id, itens };
}

/** A cliente pede a devolução de `partes` ([{ i: índice da linha, qtd }]) do pedido `p`; devolve o id da devolução. */
async function pedir(c, p, partes) {
  await logar(c, U_CLIENTE);
  const r = await rpc(
    c,
    `SELECT public.solicitar_devolucao($1::uuid, $2::jsonb, 'desisti', NULL, 'reembolso', 'entrega_na_loja') AS r`,
    [
      p.id,
      JSON.stringify(
        partes.map(({ i, qtd }) => ({
          order_item_id: p.itens[i],
          quantidade: qtd,
        })),
      ),
    ],
  );
  return r.id;
}
const inteira = (linhas) => linhas.map((l, i) => ({ i, qtd: l.qtd }));
const valorItens = (c, id) =>
  valorUnico(
    c,
    "SELECT valor_itens::text FROM public.devolucoes WHERE id = $1",
    [id],
  );

async function ateRecebida(c, devolucaoId) {
  await logar(c, U_ADMIN);
  await rpc(c, "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r", [
    devolucaoId,
  ]);
  await rpc(
    c,
    "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida') AS r",
    [devolucaoId],
  );
}
/** Conclui pelo caminho da lojista: valor DEFAULT (o que a ficha sugere e envia), todos os itens voltando com `condicao`. */
async function concluir(c, devolucaoId, condicao = "nova") {
  await ateRecebida(c, devolucaoId);
  const itens = (
    await c.query(
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [devolucaoId],
    )
  ).rows;
  const r = await rpc(
    c,
    "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
    [
      devolucaoId,
      JSON.stringify(
        itens.map((i) => ({
          item_id: i.id,
          condicao,
          reestocar: condicao === "nova",
        })),
      ),
    ],
  );
  assert.equal(r.status, "concluida");
  return r;
}
const saldoDe = (c, pedidoId) =>
  valorUnico(c, "SELECT public.pedido__saldo_a_estornar($1::uuid)::text", [
    pedidoId,
  ]);

/** Uma recusa esperada: dentro de um savepoint, para o erro não envenenar a transação do cenário. */
async function recusa(c, fn, padrao) {
  await c.query("SAVEPOINT recusa");
  try {
    await assert.rejects(fn, padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa");
    await c.query("RELEASE SAVEPOINT recusa");
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
const PROVAS = [];
function prova(nome, corpo) {
  PROVAS.push({
    nome,
    corpo: async (c) => {
      await c.query("BEGIN");
      try {
        await corpo(c);
      } finally {
        await c.query("ROLLBACK");
      }
    },
  });
}

const CAMISAS = [
  { precoC: 5990, qtd: 1 },
  { precoC: 5990, qtd: 1 },
  { precoC: 5990, qtd: 1 },
];
const DEZ = [
  { precoC: 1000, qtd: 1 },
  { precoC: 1000, qtd: 1 },
  { precoC: 1000, qtd: 1 },
];

/** O exemplo do defeito: devolve o valor gravado pela devolução do pedido inteiro. */
async function inteiraDasCamisas(c) {
  const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
  return valorItens(c, await pedir(c, p, inteira(CAMISAS)));
}

prova(
  "(o defeito) 3 x R$ 59,90 com cupom de R$ 20,00 paga 159,70 e a devolução inteira devolve 159,70; 3 x R$ 10,00 com cupom de R$ 2,00 devolve 28,00",
  async (c) => {
    assert.equal(
      await inteiraDasCamisas(c),
      "159.70",
      "159,69 era o defeito (1 centavo a menos do que foi pago)",
    );
    const p = await pedido(c, { linhas: DEZ, cupomC: 200 });
    assert.equal(
      await valorItens(c, await pedir(c, p, inteira(DEZ))),
      "28.00",
      "27,99 era o defeito",
    );
  },
);

// Gerador determinístico (xorshift): o MESMO conjunto de pedidos em toda execução.
function gerador(semente) {
  let s = semente >>> 0 || 1;
  return (n) => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s % n;
  };
}

prova(
  "(o defeito, em geral) 200 pedidos de 2 a 4 linhas com cupom fixo ou em %: a devolução inteira fecha no centavo no que foi pago",
  async (c) => {
    const sorteio = gerador(20261698);
    let comCupomQueDesvia = 0;
    for (let n = 0; n < 200; n += 1) {
      const quantas = 2 + sorteio(3);
      const linhas = Array.from({ length: quantas }, () => ({
        precoC: 500 + sorteio(11500),
        qtd: 1 + sorteio(3),
      }));
      const sub = linhas.reduce((s, l) => s + l.precoC * l.qtd, 0);
      const cupomC =
        sorteio(2) === 0
          ? 500 + sorteio(4500)
          : Math.round((sub * (5 + sorteio(26))) / 100);
      const pago = sub - Math.min(cupomC, sub);
      // Conta independente: a soma das linhas inteiras, arredondada uma vez por linha, contra o pago.
      const somaDasLinhas = linhas.reduce(
        (s, l) => s + acumuladoC(l.precoC, pago, sub, l.qtd),
        0,
      );
      if (somaDasLinhas !== pago) comCupomQueDesvia += 1;
      const p = await pedido(c, { linhas, cupomC: Math.min(cupomC, sub) });
      const id = await pedir(c, p, inteira(linhas));
      assert.equal(
        await valorItens(c, id),
        reais(pago),
        `pedido ${n} (${JSON.stringify(linhas)}, cupom ${cupomC}): a devolução inteira tem de devolver ${reais(pago)}`,
      );
    }
    assert.ok(
      comCupomQueDesvia >= 10,
      `a amostra tem de conter pedidos em que a soma das linhas não fecha (${comCupomQueDesvia}); senão a prova não mede o defeito`,
    );
  },
);

prova(
  "(não muda) uma linha só: 3 x R$ 50,00 com cupom de R$ 2,00 devolve 49,33 / 98,67 / 148,00; sem cupom e com cupom que zera o pedido, nada muda",
  async (c) => {
    const tres = [{ precoC: 5000, qtd: 3 }];
    for (const [qtd, esperado] of [
      [1, "49.33"],
      [2, "98.67"],
      [3, "148.00"],
    ]) {
      const p = await pedido(c, { linhas: tres, cupomC: 200 });
      assert.equal(
        await valorItens(c, await pedir(c, p, [{ i: 0, qtd }])),
        esperado,
        `${qtd} de 3 unidades`,
      );
    }
    // Sem cupom: preço x quantidade, linha por linha, como sempre.
    const sem = [
      { precoC: 3333, qtd: 2 },
      { precoC: 1999, qtd: 3 },
      { precoC: 1, qtd: 1 },
    ];
    const ps = await pedido(c, { linhas: sem });
    assert.equal(
      await valorItens(c, await pedir(c, ps, inteira(sem))),
      reais(3333 * 2 + 1999 * 3 + 1),
    );
    // Cupom igual ao subtotal (pedido de R$ 0,00 pelos itens): nada a devolver pelos itens, sem erro e sem valor negativo.
    const zerado = await pedido(c, { linhas: CAMISAS, cupomC: 5990 * 3 });
    assert.equal(
      await valorItens(c, await pedir(c, zerado, inteira(CAMISAS))),
      "0.00",
    );
  },
);

prova(
  "(não muda) dado antigo cujos itens não somam o subtotal fica como era: 3 x R$ 30,00 num pedido de subtotal 100,00 com cupom de 10,00 devolve 81,00",
  async (c) => {
    const tres = [
      { precoC: 3000, qtd: 1 },
      { precoC: 3000, qtd: 1 },
      { precoC: 3000, qtd: 1 },
    ];
    const p = await pedido(c, { linhas: tres, cupomC: 1000, subtotalC: 10000 });
    assert.equal(
      await valorItens(c, await pedir(c, p, inteira(tres))),
      "81.00",
      "a conta do pedido não fecha com os itens: o corpo de antes (soma das linhas) é mantido, nunca inventa 90,00",
    );
  },
);

/** Devolução PARCIAL: as linhas 1 e 2 das camisas (106,46, o proporcional) e depois só uma unidade de duas. */
async function parcialDasCamisas(c) {
  const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
  return valorItens(
    c,
    await pedir(c, p, [
      { i: 0, qtd: 1 },
      { i: 1, qtd: 1 },
    ]),
  );
}
prova(
  "(parcial) devolver parte das linhas ou das unidades NÃO fecha o centavo: 2 de 3 camisas = 106,46 (não 106,47); 1 de 2 unidades segue o proporcional",
  async (c) => {
    assert.equal(
      await parcialDasCamisas(c),
      "106.46",
      "duas linhas de 53,23: o centavo só entra em quem fecha o pedido",
    );
    // 1 de 2 unidades de uma linha, mais a outra linha inteira: ainda falta uma unidade, então é parcial e vale o acumulado de cada linha.
    const linhas = [
      { precoC: 3000, qtd: 2 },
      { precoC: 3000, qtd: 1 },
    ];
    const p = await pedido(c, { linhas, cupomC: 100 });
    const sub = 9000;
    const pago = sub - 100;
    const esperado =
      acumuladoC(3000, pago, sub, 1) + acumuladoC(3000, pago, sub, 1);
    assert.equal(
      await valorItens(
        c,
        await pedir(c, p, [
          { i: 0, qtd: 1 },
          { i: 1, qtd: 1 },
        ]),
      ),
      reais(esperado),
    );
  },
);

prova(
  "(em partes) 3 camisas devolvidas em 3 devoluções, cada uma concluída antes da seguinte: as duas primeiras valem 53,23 e a ÚLTIMA fecha em 53,24; soma 159,70 e saldo zero",
  async (c) => {
    const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
    const valores = [];
    let reembolsado = 0;
    for (let i = 0; i < 3; i += 1) {
      const id = await pedir(c, p, [{ i, qtd: 1 }]);
      valores.push(await valorItens(c, id));
      const r = await concluir(c, id);
      reembolsado += Math.round(Number(r.valor_reembolso) * 100);
    }
    assert.deepEqual(valores, ["53.23", "53.23", "53.24"]);
    assert.equal(
      reembolsado,
      15970,
      "a soma dos reembolsos é exatamente o que foi pago",
    );
    assert.equal(await saldoDe(c, p.id), "0.00");
  },
);

prova(
  "(dupla devolução) com uma em andamento a segunda é recusada; recusada a primeira a nova fecha em 159,70 (não 159,71); concluída, o que voltou não volta de novo",
  async (c) => {
    const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
    const primeira = await pedir(c, p, inteira(CAMISAS));
    assert.equal(await valorItens(c, primeira), "159.70");
    await recusa(
      c,
      () => pedir(c, p, inteira(CAMISAS)),
      /Já existe uma devolução em andamento/,
    );
    await logar(c, U_ADMIN);
    await rpc(
      c,
      "SELECT public.admin_devolucao_decidir($1::uuid, false, 'Fora do combinado com a loja') AS r",
      [primeira],
    );
    const nova = await pedir(c, p, inteira(CAMISAS));
    assert.equal(
      await valorItens(c, nova),
      "159.70",
      "a recusada não conta como devolvida: a nova devolve o pago, sem o centavo em dobro",
    );
    const r = await concluir(c, nova);
    assert.equal(Number(r.valor_reembolso), 159.7);
    assert.equal(await saldoDe(c, p.id), "0.00");
    await recusa(
      c,
      () => pedir(c, p, [{ i: 0, qtd: 1 }]),
      /Quantidade indisponível/,
    );
  },
);

prova(
  "(não veio) a unidade marcada 'Não veio' não conta como devolvida: as outras linhas seguem PARCIAIS (106,46) e a devolução que a leva de volta fecha (53,24)",
  async (c) => {
    const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
    const primeira = await pedir(c, p, [{ i: 0, qtd: 1 }]);
    assert.equal(await valorItens(c, primeira), "53.23");
    await concluir(c, primeira, "ausente");
    const outras = await pedir(c, p, [
      { i: 1, qtd: 1 },
      { i: 2, qtd: 1 },
    ]);
    assert.equal(
      await valorItens(c, outras),
      "106.46",
      "a linha 1 não voltou: o pedido ainda não está coberto, não fecha o centavo",
    );
    await concluir(c, outras);
    const volta = await pedir(c, p, [{ i: 0, qtd: 1 }]);
    assert.equal(
      await valorItens(c, volta),
      "53.24",
      "agora as três linhas estão cobertas: esta fecha",
    );
  },
);

/**
 * Encerra a devolução `id` de um jeito que a tira da conta (recusada, cancelada ou reprovada na inspeção), pelas portas de verdade:
 * a loja recusa, a cliente cancela (ainda solicitada) ou a loja reprova o produto recebido.
 */
async function encerrar(c, id, como) {
  if (como === "cancelada") {
    await logar(c, U_CLIENTE);
    await rpc(c, "SELECT public.cancelar_devolucao($1::uuid) AS r", [id]);
  } else if (como === "recusada") {
    await logar(c, U_ADMIN);
    await rpc(
      c,
      "SELECT public.admin_devolucao_decidir($1::uuid, false, 'Fora do combinado com a loja') AS r",
      [id],
    );
  } else {
    await ateRecebida(c, id);
    await rpc(
      c,
      "SELECT public.admin_devolucao_reprovar($1::uuid, 'Produto fora do estado combinado') AS r",
      [id],
    );
  }
  assert.equal(
    await valorUnico(c, "SELECT status FROM public.devolucoes WHERE id = $1", [
      id,
    ]),
    como,
  );
}

/** A inteira das camisas encerrada de um jeito (`como`) e, depois, a devolução de 2 das 3 linhas: devolve o valor dessa segunda. */
async function parcialDepoisDaInteiraEncerrada(c, como) {
  const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
  const primeira = await pedir(c, p, inteira(CAMISAS));
  assert.equal(await valorItens(c, primeira), "159.70");
  await encerrar(c, primeira, como);
  return valorItens(
    c,
    await pedir(c, p, [
      { i: 0, qtd: 1 },
      { i: 1, qtd: 1 },
    ]),
  );
}
const ENCERRAMENTOS = ["recusada", "cancelada", "reprovada"];
for (const como of ENCERRAMENTOS) {
  prova(
    `(encerrada: ${como}) a devolução inteira ${como} não conta como devolvida: a nova de 2 das 3 camisas é PARCIAL (106,46), não fecha o centavo (106,47)`,
    async (c) => {
      assert.equal(
        await parcialDepoisDaInteiraEncerrada(c, como),
        "106.46",
        `a inteira ${como} não cobre o pedido: só duas linhas voltam, o centavo do cupom não entra`,
      );
    },
  );
}

/** 3 x R$ 10,00 e um brinde de R$ 0,00, com cupom de R$ 1,00: cada linha paga vale 9,67 (soma 29,01 de 29,00 pagos), ajuste de -0,01. */
const COM_BRINDE = [
  { precoC: 1000, qtd: 1 },
  { precoC: 1000, qtd: 1 },
  { precoC: 1000, qtd: 1 },
  { precoC: 0, qtd: 1 },
];
/** As três linhas pagas primeiro e o brinde por último: o valor gravado pela devolução do brinde. */
async function brindeDevolvidoPorUltimo(c) {
  const p = await pedido(c, { linhas: COM_BRINDE, cupomC: 100 });
  const pagas = await pedir(c, p, [
    { i: 0, qtd: 1 },
    { i: 1, qtd: 1 },
    { i: 2, qtd: 1 },
  ]);
  assert.equal(
    await valorItens(c, pagas),
    "29.00",
    "29,01 pelas linhas, preso em 29,00 pelo que o pedido cobrou depois do cupom",
  );
  // Com uma devolução em andamento a segunda é recusada: a das linhas pagas conclui antes de o brinde voltar.
  await concluir(c, pagas);
  return valorItens(c, await pedir(c, p, [{ i: 3, qtd: 1 }]));
}
prova(
  "(brinde por último) com o arredondamento das linhas pagas acima do cobrado, a devolução do brinde de R$ 0,00 que fecha o pedido vale 0,00, nunca negativo",
  async (c) => {
    assert.equal(
      await brindeDevolvidoPorUltimo(c),
      "0.00",
      "o ajuste é de -0,01 e o valor do brinde é 0,00: o piso em zero impede o valor negativo",
    );
  },
);

prova(
  "(fim a fim) concluída pelo valor que a ficha sugere, a devolução inteira reembolsa os 159,70 pagos e o saldo a estornar zera",
  async (c) => {
    const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
    const id = await pedir(c, p, inteira(CAMISAS));
    const r = await concluir(c, id);
    assert.equal(
      Number(r.valor_reembolso),
      159.7,
      "159,69 deixava R$ 0,01 no pedido para sempre",
    );
    assert.equal(await saldoDe(c, p.id), "0.00");
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
// Mutantes: cada um troca UM trecho do corpo novo (alvo único), dentro de um savepoint, e o cenário que o pega tem de CAIR.
// ---------------------------------------------------------------------------------------------------------------------------------
async function comMutante(c, de, para, cenario) {
  assert.equal(
    NOVA.def.split(de).length - 1,
    1,
    `mutante sem alvo único: ${de}`,
  );
  const mutante = NOVA.def.replace(de, () => para);
  assert.notEqual(mutante, NOVA.def);
  await c.query("SAVEPOINT mutante");
  try {
    await c.query(mutante);
    await cenario(c);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT mutante");
    await c.query("RELEASE SAVEPOINT mutante");
  }
}

prova(
  "(mutante) sem o ajuste a devolução inteira volta a ser 159,69; sem a condição de cobrir tudo a parcial vira 106,47; sem conferir os itens contra o subtotal o dado antigo vira 90,00",
  async (c) => {
    await comMutante(
      c,
      "      v_valor := GREATEST(v_valor + v_ajuste, 0);",
      "      v_valor := v_valor;",
      async (x) => {
        await assert.rejects(
          async () => assert.equal(await inteiraDasCamisas(x), "159.70"),
          /159\.69/,
        );
      },
    );
    await comMutante(
      c,
      "IF v_fecha_o_pedido AND v_o.subtotal > 0 THEN",
      "IF v_o.subtotal > 0 THEN",
      async (x) => {
        await assert.rejects(
          async () => assert.equal(await parcialDasCamisas(x), "106.46"),
          /106\.47/,
        );
      },
    );
    await comMutante(
      c,
      "IF round(v_soma_dos_itens, 2) = round(v_o.subtotal, 2) THEN",
      "IF true THEN",
      async (x) => {
        const tres = [
          { precoC: 3000, qtd: 1 },
          { precoC: 3000, qtd: 1 },
          { precoC: 3000, qtd: 1 },
        ];
        const p = await pedido(x, {
          linhas: tres,
          cupomC: 1000,
          subtotalC: 10000,
        });
        await assert.rejects(
          async () =>
            assert.equal(
              await valorItens(x, await pedir(x, p, inteira(tres))),
              "81.00",
            ),
          /90\.00/,
        );
      },
    );
  },
);

prova(
  "(mutante) contando o 'Não veio' como devolvido, a devolução das outras linhas fecharia o centavo antes da hora (106,47)",
  async (c) => {
    await comMutante(
      c,
      "AND di.condicao IS DISTINCT FROM 'ausente'), 0)",
      "AND true), 0)",
      async (x) => {
        const p = await pedido(x, { linhas: CAMISAS, cupomC: 2000 });
        const primeira = await pedir(x, p, [{ i: 0, qtd: 1 }]);
        await concluir(x, primeira, "ausente");
        const outras = await pedir(x, p, [
          { i: 1, qtd: 1 },
          { i: 2, qtd: 1 },
        ]);
        await assert.rejects(
          async () => assert.equal(await valorItens(x, outras), "106.46"),
          /106\.47/,
        );
      },
    );
  },
);

const LISTA_FECHA = [
  "                     WHERE di.order_item_id = oi.id",
  "                       AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
].join("\n");
for (const como of ENCERRAMENTOS) {
  prova(
    `(mutante) sem '${como}' na lista que decide se a devolução fecha o pedido, a inteira ${como} seguiria contando e a parcial fecharia o centavo antes da hora (106,47)`,
    async (c) => {
      const restantes = ENCERRAMENTOS.filter((n) => n !== como)
        .map((n) => `'${n}'`)
        .join(", ");
      await comMutante(
        c,
        LISTA_FECHA,
        LISTA_FECHA.replace(
          "('recusada', 'cancelada', 'reprovada')",
          `(${restantes})`,
        ),
        async (x) => {
          await assert.rejects(
            async () =>
              assert.equal(
                await parcialDepoisDaInteiraEncerrada(x, como),
                "106.46",
              ),
            /106\.47/,
          );
        },
      );
    },
  );
}

prova(
  "(mutante) sem o piso em zero do ajuste, o brinde de R$ 0,00 devolvido por último tentaria gravar -0,01 e o banco recusa (devolucoes_valor_itens_check)",
  async (c) => {
    await comMutante(
      c,
      "      v_valor := GREATEST(v_valor + v_ajuste, 0);",
      "      v_valor := v_valor + v_ajuste;",
      async (x) => {
        await assert.rejects(
          async () => assert.equal(await brindeDevolvidoPorUltimo(x), "0.00"),
          /devolucoes_valor_itens_check/,
        );
      },
    );
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
// Migration: pré-voo, repetição, rollback, dado que já existia, atomicidade.
// ---------------------------------------------------------------------------------------------------------------------------------
const corpoVivo = (c) =>
  valorUnico(
    c,
    "SELECT replace(prosrc, chr(13), '') FROM pg_proc WHERE oid = to_regprocedure($1)",
    [ASSINATURA],
  );
const atributos = (c) =>
  valorUnico(
    c,
    `SELECT ((to_jsonb(p) - 'prosrc')::text || '|' || COALESCE(p.proacl::text, '') || '|' || COALESCE(obj_description(p.oid, 'pg_proc'), ''))
       FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
    [ASSINATURA],
  );

prova(
  "(migration) corpo desconhecido: migration e rollback recusam sem escrever; reaplicar e repetir o rollback dão o mesmo estado, com os mesmos atributos e a mesma ACL",
  async (c) => {
    assert.equal(
      md5(await corpoVivo(c)),
      HASH_NOVO,
      "base sem a 1698 aplicada",
    );
    const antes = await atributos(c);

    // Corpo mexido por fora: nenhum dos dois arquivos escreve nada.
    await c.query("SAVEPOINT estranho");
    const def = await valorUnico(
      c,
      "SELECT pg_get_functiondef(to_regprocedure($1))",
      [ASSINATURA],
    );
    assert.ok(def.includes("v_dias := v_hoje - v_entregue_dia;"));
    await c.query(
      def.replace(
        "v_dias := v_hoje - v_entregue_dia;",
        "v_dias := v_hoje - v_entregue_dia; -- mexido por fora",
      ),
    );
    const estranho = await corpoVivo(c);
    for (const arquivo of [MIGRATION, ROLLBACK]) {
      await c.query("SAVEPOINT tentativa");
      await assert.rejects(
        () => c.query(arquivo),
        /B1_BASELINE_DIVERGENT: corpo vivo de solicitar_devolucao/,
      );
      await c.query("ROLLBACK TO SAVEPOINT tentativa");
      assert.equal(await corpoVivo(c), estranho, "a recusa não pode escrever");
    }
    await c.query("ROLLBACK TO SAVEPOINT estranho");
    assert.equal(md5(await corpoVivo(c)), HASH_NOVO);

    // Reaplicar a migration (2x): o mesmo estado.
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    assert.equal(md5(await corpoVivo(c)), HASH_NOVO);
    assert.equal(await atributos(c), antes);

    // Rollback (2x): o corpo da 1684 byte a byte, mesmos atributos e ACL, e o defeito VOLTA.
    await c.query(ROLLBACK);
    await c.query(ROLLBACK);
    assert.equal(await corpoVivo(c), ANTERIOR.corpo);
    assert.equal(md5(await corpoVivo(c)), HASH_ANTERIOR);
    assert.equal(await atributos(c), antes);
    assert.equal(
      await inteiraDasCamisas(c),
      "159.69",
      "sem a migration o defeito volta: é isto que ela conserta",
    );

    // Reaplicar depois do rollback volta ao aplicado.
    await c.query(MIGRATION);
    assert.equal(await corpoVivo(c), NOVA.corpo);
    assert.equal(await inteiraDasCamisas(c), "159.70");
  },
);

prova(
  "(migration) a devolução pedida ANTES da migration mantém o valor que gravou (ela não reescreve dado); conferência sabotada derruba a migration inteira",
  async (c) => {
    await c.query(ROLLBACK);
    const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
    const velha = await pedir(c, p, inteira(CAMISAS));
    assert.equal(await valorItens(c, velha), "159.69");
    const gravadoAntes = (
      await c.query("SELECT * FROM public.devolucoes WHERE id = $1", [velha])
    ).rows[0];

    await c.query(MIGRATION);
    const gravadoDepois = (
      await c.query("SELECT * FROM public.devolucoes WHERE id = $1", [velha])
    ).rows[0];
    assert.deepEqual(
      gravadoDepois,
      gravadoAntes,
      "a devolução que já existia não muda de valor nem de nada",
    );
    assert.equal(
      await valorUnico(
        c,
        "SELECT count(*)::int FROM public.devolucoes WHERE order_id = $1",
        [p.id],
      ),
      1,
    );

    // Atômica: a conferência final sabotada derruba a migration INTEIRA (o corpo fica o de antes).
    await c.query(ROLLBACK);
    const conferencia = `IF v_hash IS DISTINCT FROM '${HASH_NOVO}' THEN`;
    assert.equal(MIGRATION.split(conferencia).length - 1, 1);
    await c.query("SAVEPOINT atomica");
    await assert.rejects(
      () =>
        c.query(
          MIGRATION.replace(conferencia, "IF v_hash IS DISTINCT FROM 'x' THEN"),
        ),
      /conferencia 20261698: corpo vivo de solicitar_devolucao/,
    );
    await c.query("ROLLBACK TO SAVEPOINT atomica");
    assert.equal(md5(await corpoVivo(c)), HASH_ANTERIOR);
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
// Corrida: duas conexões reais pedindo a devolução inteira do MESMO pedido. Grava no clone (o rodar-isolado o descarta).
// ---------------------------------------------------------------------------------------------------------------------------------
PROVAS.push({
  nome: "(corrida) duas conexões pedindo a devolução inteira do mesmo pedido ao mesmo tempo: uma grava (159,70), a outra espera a trava do pedido e é recusada",
  corpo: async (c) => {
    const url = lerDatabaseUrlEfemera();
    const a = new Client({ connectionString: url });
    const b = new Client({ connectionString: url });
    await a.connect();
    await b.connect();
    try {
      const p = await pedido(c, { linhas: CAMISAS, cupomC: 2000 });
      await a.query("BEGIN");
      const ganha = await pedir(a, p, inteira(CAMISAS));
      await logar(b, U_CLIENTE);
      const perde = pedir(b, p, inteira(CAMISAS)).then(
        () => ({ ok: true }),
        (erro) => ({ ok: false, erro }),
      );
      // Espera a segunda sentar na trava do pedido (FOR UPDATE) antes de a primeira confirmar.
      let esperando = false;
      for (let i = 0; i < 100 && !esperando; i += 1) {
        esperando =
          (
            await c.query(
              "SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'",
              [b.processID],
            )
          ).rowCount === 1;
        if (!esperando) await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(
        esperando,
        "a segunda chamada tinha de esperar a trava do pedido",
      );
      await a.query("COMMIT");
      const resultado = await perde;
      assert.equal(resultado.ok, false);
      assert.match(
        resultado.erro.message,
        /Já existe uma devolução em andamento/,
      );
      const rows = (
        await c.query(
          "SELECT id, valor_itens::text AS v FROM public.devolucoes WHERE order_id = $1",
          [p.id],
        )
      ).rows;
      assert.deepEqual(rows, [{ id: ganha, v: "159.70" }]);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      await a.end().catch(() => {});
      await b.end().catch(() => {});
    }
  },
});

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  try {
    await c.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }

  const linhas = [];
  try {
    // A 20261716000000 moveu o corpo para devolucao__abrir: esta prova mede a 1698 (a conta, que a 1716 só reaproveita).
    await desfazerALojaRegistraADevolucaoNaTransacao(c);
    await semear(c);
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo(c);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        console.error(`  FALHOU ${nome}`);
        console.error(`    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
        anexarAoSummary(
          "Prova viva da devolução inteira que devolve o que foi pago (rpc-ci)",
          linhas.join("\n"),
        );
        falhar(
          "FALHOU",
          "A devolução inteira deixou de devolver o que foi pago — ver acima qual cenário.",
        );
      }
    }
  } finally {
    await c.end().catch(() => {});
  }

  console.log(
    `\n[devolucao-inteira] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
  anexarAoSummary(
    "Prova viva da devolução inteira que devolve o que foi pago (rpc-ci)",
    `${linhas.join("\n")}\n\n**${PROVAS.length}/${PROVAS.length} provas** contra as migrations aplicadas do zero.`,
  );
}

main();
