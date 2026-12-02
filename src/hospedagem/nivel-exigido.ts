// O nível de banco que ESTE código exige (lote Q, Q8b): o maior número de
// migration que conta para a release. O porteiro o compara com
// `public.nivel_do_banco()` (válvula de nível, `valvula-de-nivel.ts`).
//
// ESPELHO de `nivel-exigido.json`, que é a FONTE (`node
// scripts/frota/nivel-exigido.mjs --escrever` a grava a partir de
// `supabase/migrations`). Mora aqui como constante TS porque este módulo está
// no grafo da BORDA (`middleware.ts`): importar JSON ali nunca foi feito, o
// Deno dos testes recusa JSON sem atributo e o empacotador real da Vercel não
// foi provado com isso. Quem muda a fonte muda este número junto:
// `tests/front/nivel-exigido-do-porteiro-igual-ao-json.test.ts` reprova o PR
// se os dois divergirem. Só constante: sem import, sem efeito, sem ambiente.
export const NIVEL_EXIGIDO = 20262000000000;
