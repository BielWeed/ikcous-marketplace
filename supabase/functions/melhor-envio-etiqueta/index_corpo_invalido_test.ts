// @ts-nocheck
// Auditoria defensiva (LOTE-708, 29/11/2026): o `req.json()` do handler ficava
// dentro do `try` de topo. Corpo vazio ou JSON quebrado lançava, e `null`
// passava pelo parse e quebrava na desestruturação — os três viravam o 500
// "Não foi possível gerar a etiqueta agora", a frase de falha da LOJA, para um
// erro de quem chamou. Agora: corpo que não seja um OBJETO é 400
// "Corpo inválido.", na mesma posição das outras recusas de formato (antes da
// porta de admin, como o "Id do pedido é obrigatório." — ver
// index_dinheiro_e_recusas_do_handler_test.ts). Sem rede: a recusa sai antes
// de montar qualquer client; um fetch que falha alto prova isso.
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts"
import { handler } from "./index.ts"

async function chamar(corpoBruto: string) {
    const fetchAnterior = globalThis.fetch
    let chamadasDeRede = 0
    globalThis.fetch = ((..._args: unknown[]) => {
        chamadasDeRede++
        return Promise.reject(new Error("nenhuma chamada de rede com corpo inválido"))
    }) as any
    try {
        const resposta = await handler(
            new Request("https://x/", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-ficticio" },
                body: corpoBruto,
            }),
        )
        return { resposta, corpo: await resposta.json(), chamadasDeRede }
    } finally {
        globalThis.fetch = fetchAnterior
    }
}

for (const [rotulo, corpoBruto] of [
    ["vazio", ""],
    ["JSON quebrado", "{"],
    ["null", "null"],
    ["lista", "[]"],
    ["lista com objeto", '[{"action":"gerar_etiqueta","orderId":"pedido-1"}]'],
    ["número", "5"],
    ["texto", '"gerar_etiqueta"'],
] as const) {
    Deno.test(`corpo ${rotulo}: 400 'Corpo inválido.' com CORS, sem rede (nada de admin, banco ou ME)`, async () => {
        const { resposta, corpo, chamadasDeRede } = await chamar(corpoBruto)
        assertEquals(resposta.status, 400)
        assertEquals(corpo, { error: "Corpo inválido." })
        assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*")
        assertEquals(chamadasDeRede, 0)
    })
}

Deno.test("CONTROLE: objeto sem orderId segue para a recusa de sempre ('Id do pedido é obrigatório.')", async () => {
    const { resposta, corpo } = await chamar('{"action":"gerar_etiqueta"}')
    assertEquals(resposta.status, 400)
    assertEquals(corpo, { error: "Id do pedido é obrigatório." })
})
