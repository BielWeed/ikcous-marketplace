"use strict";

// Semente dos testes de avaliação que continuam passando pela RLS da cliente.
// Entregue sem pagamento confirmado: não altera o selo no meio da outra prova.
async function semearEntregaParaAvaliar(c, uid, ...produtos) {
  const {
    rows: [{ id }],
  } = await c.query(
    `INSERT INTO public.marketplace_orders (user_id,customer_data,customer_name,subtotal,total,payment_status,status)
     VALUES ($1,'{}'::jsonb,'Pessoa ficticia',$2,$2,'aguardando','delivered') RETURNING id`,
    [uid, 100 * produtos.length],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id,product_id,quantity,price)
     SELECT $1, produto, 1, 100 FROM unnest($2::uuid[]) AS produto`,
    [id, produtos],
  );
}

module.exports = { semearEntregaParaAvaliar };
