// A frase de prazo que quem compra SEM conta lê na tela "Pedido recebido!" e no
// comprovante por e-mail. Vale só para o pedido que o banco cancela sozinho:
// visitante, fora do pagamento online, ainda "pendente" e sem pagamento marcado
// (`expirar_pedidos_vencidos`, 72 h — migration 20261681000000; na edge o prazo é
// `PRAZO_DO_VISITANTE_MS`, em `aviso-visitante-vence.ts`).
//
// Só diz o que o banco faz: o pedido é cancelado. Não promete devolução (nesse
// caminho nada foi cobrado: o pagamento é na entrega/retirada) nem aviso à
// cliente (só sai e-mail se ela deixou um). A edge `comprovante.ts` guarda a
// MESMA frase (não importa de `src/`): `comprovante_test.ts` compara as duas.
export const AVISO_DE_ACEITE_DA_VISITANTE =
  "A loja tem até 3 dias para aceitar o pedido; sem aceite, ele é cancelado.";

// O pedido de quem TEM conta, nas mesmas condições, vence em 7 dias
// (`DIAS_PARA_VENCER_PEDIDO_DE_CONTA`; migration 20261703000000). Só a tela
// "Pedido recebido!" a usa: o pedido que ela mostra acabou de ser criado, logo
// é sempre posterior ao início da regra.
export const AVISO_DE_ACEITE_DA_CONTA =
  "A loja tem até 7 dias para aceitar o pedido; sem aceite, ele é cancelado.";
