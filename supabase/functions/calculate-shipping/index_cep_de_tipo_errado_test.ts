// @ts-nocheck
// Auditoria defensiva (LOTE-708, 29/11/2026): o CEP de destino passava direto
// por `String(cep)`. Com `{"cep":{"toString":1}}` o `String()` lança ("Cannot
// convert object to primitive value") e a resposta era o 500 "Tente de novo"
// de falha da loja; com `[["01001000"]]` o `String()` achatava a lista para
// "01001000" e a cotação SEGUIA. O CEP tem de ser texto ou número: o resto é
// 400 "CEP inválido", antes de ler o banco ou chamar transportadora.
// Dublês: os de `apoio-dos-testes.ts`; nenhuma rede.
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts"
import { bancoFalso, cotacao, rodar } from "./apoio-dos-testes.ts"

for (const [rotulo, cep] of [
    ["objeto com toString que não é função", { toString: 1 }],
    ["objeto vazio", {}],
    ["lista aninhada com o CEP certo", [["01001000"]]],
    ["lista com o CEP certo", ["01001-000"]],
    ["booleano true", true],
] as const) {
    Deno.test(`CEP ${rotulo}: 400 'CEP inválido', sem ler o banco nem chamar transportadora`, async () => {
        const banco = bancoFalso()
        const { resposta, corpo, chamadas, registro } = await rodar(cotacao({ cep }), { banco })
        assertEquals(resposta.status, 400)
        assertEquals(corpo, { error: "CEP inválido" })
        assertEquals(chamadas.length, 0)
        assertEquals(registro.eventos, [])
    })
}

Deno.test("CONTROLE: CEP em texto e em número (8 dígitos) seguem para a cotação", async () => {
    for (const cep of ["01001-000", 38500120]) {
        const { resposta, corpo } = await rodar(cotacao({ cep }), { banco: bancoFalso() })
        assertEquals(corpo?.error === "CEP inválido", false, `cep=${JSON.stringify(cep)}: ${resposta.status}`)
    }
})
