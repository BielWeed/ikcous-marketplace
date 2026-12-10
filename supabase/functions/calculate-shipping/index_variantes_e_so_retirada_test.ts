// @ts-nocheck
// Regressões na `calculate-shipping/index.ts`:
// 1. Falha ao ler `product_variants` deve falhar fechado do mesmo jeito que a
//    falha ao ler `produtos` — nunca seguir com valor nulo, calcular frete
//    grátis por valor errado e gravar no cache.
// 2. Atalho `free-shipping-promo` não é oferecido quando a loja está em modo
//    SÓ RETIRADA (sem entrega na cidade e sem transportadora ligada fora).
//    Loja que entrega para fora sem transportadora ligada mantém o
//    comportamento atual.
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts"
import {
    bancoFalso,
    cotacao,
    LINHA_SF,
    linhaLigados,
    PRODUTO_P1,
    rodar,
} from "./apoio-dos-testes.ts"

const ENDERECO = "Rua das Flores, 100 - Centro"
const CEP_LOCAL = "38500-120"
const CEP_FORA = "01001-000"
const ids = (corpo: any) => corpo.options.map((o: any) => o.id)

const CARRINHO_COM_VARIANTE = [{ product: { id: "p1" }, variantId: "v1", quantity: 1 }]

// ── Falha ao ler product_variants falha fechado como produtos ────────────────

Deno.test("leitura de product_variants: falha em estratégia acima_de_valor -> 503, sem provedor nem cache", async () => {
    const banco = bancoFalso({
        falhaAoLerVariantes: true,
        config: {
            national_shipping_strategy: "acima_de_valor",
            national_shipping_min: 100,
            national_discount_type: null,
            national_discount_value: 0,
            national_benefit_scope: "todas",
        },
        produtos: [{ ...PRODUTO_P1, preco_venda: 50 }],
    })
    const { resposta, corpo, chamadas, registro } = await rodar(
        cotacao({ cart: CARRINHO_COM_VARIANTE }),
        { banco },
    )
    assertEquals(resposta.status, 503)
    assertEquals(corpo.options, undefined)
    assertEquals(corpo.error, "Não foi possível calcular o frete agora. Tente novamente em instantes.")
    assertEquals(chamadas.length, 0)
    assertEquals(registro.upsertsCache.length, 0)
    assertEquals(registro.eventos.includes("select:shipping_quotes_cache"), false)
    assertEquals(registro.logs.at(-1)?.status, "error")
})

Deno.test("leitura de product_variants: falha nacional em 'só retiro' -> só retirada, cotacaoIncompleta true e sem cache", async () => {
    const banco = bancoFalso({
        falhaAoLerVariantes: true,
        config: {
            local_delivery_enabled: false,
            local_delivery_days: 1,
            enabled_shipping_methods: ["sedex", "pac", "store-pickup"],
        },
        enderecoDaLoja: ENDERECO,
    })
    const { resposta, corpo, chamadas, registro } = await rodar(
        cotacao({ cart: CARRINHO_COM_VARIANTE, aceitaRetirada: true }),
        { banco },
    )
    assertEquals(resposta.status, 200)
    assertEquals(ids(corpo), ["store-pickup"])
    assertEquals(corpo.cotacaoIncompleta, true)
    assertEquals(chamadas.length, 0)
    assertEquals(registro.upsertsCache.length, 0)
    assertEquals(registro.logs.at(-1)?.status, "error")
})

Deno.test("leitura de product_variants: falha em CEP local preserva entrega local (mesmo contrato de produtos)", async () => {
    const banco = bancoFalso({ falhaAoLerVariantes: true })
    const { resposta, corpo, chamadas, registro } = await rodar(
        cotacao({ cep: CEP_LOCAL, cart: CARRINHO_COM_VARIANTE }),
        { banco },
    )
    assertEquals(resposta.status, 200)
    assertEquals(ids(corpo), ["local-delivery"])
    assertEquals(corpo.cotacaoIncompleta, false)
    assertEquals(chamadas.length, 0)
    assertEquals(registro.upsertsCache.length, 0)
})

Deno.test("leitura de product_variants (controle): carrinho sem variantId não consulta variantes e cota normalmente", async () => {
    const banco = bancoFalso({ falhaAoLerVariantes: true })
    const { resposta, corpo, chamadas } = await rodar(cotacao(), { banco })
    assertEquals(resposta.status, 200)
    assertEquals(chamadas.length, 1)
    assertEquals(corpo.options.length > 0, true)
})

// ── free-shipping-promo em modo SÓ RETIRADA (sem entrega fora) ───────────────

const CONFIG_SO_RETIRO = {
    local_delivery_enabled: false,
    local_delivery_days: 1,
    enabled_shipping_methods: ["sedex", "pac", "store-pickup"],
    shipping_coverage: "national",
}

const ESTRATEGIAS_POR_PRODUTO: Array<[string, Record<string, unknown>]> = [
    ["free_shipping_min -1 (espelho legado)", { free_shipping_min: -1 }],
    [
        "national_shipping_strategy por_produto",
        {
            free_shipping_min: 0,
            national_shipping_strategy: "por_produto",
            national_shipping_min: 0,
            national_discount_type: null,
            national_discount_value: 0,
            national_benefit_scope: "todas",
        },
    ],
]

const SEM_TRANSPORTADORA: Array<[string, { config?: Record<string, unknown>; credenciais?: any[]; falhas?: Record<string, unknown> }]> = [
    ["legado sem credencial", { credenciais: [] }],
    ["legado com shipping_provider flat_fee", { config: { shipping_provider: "flat_fee" }, credenciais: [] }],
    ["legado com linha de credencial sem token", { credenciais: [{ provider: "superfrete", credentials: {}, updated_at: "t" }] }],
    ["multi com _ligados vazio", { credenciais: [linhaLigados([])] }],
    ["multi com provedor ligado sem token", { credenciais: [{ provider: "superfrete", credentials: {}, updated_at: "t" }, linhaLigados(["superfrete"])] }],
    ["erro ao ler credenciais", { falhas: { credenciais: "erro" } }],
]

for (const [nomeEstrategia, configEstrategia] of ESTRATEGIAS_POR_PRODUTO) {
    for (const [nomeSemTransp, extra] of SEM_TRANSPORTADORA) {
        Deno.test(`só retirada sem entrega fora (${nomeSemTransp} + ${nomeEstrategia}): NÃO oferece free-shipping-promo, só store-pickup`, async () => {
            const banco = bancoFalso({
                config: { ...CONFIG_SO_RETIRO, ...configEstrategia, ...(extra.config ?? {}) },
                credenciais: extra.credenciais,
                falhas: extra.falhas,
                produtos: [{ ...PRODUTO_P1, frete_gratis: true }],
                enderecoDaLoja: ENDERECO,
            })
            const { resposta, corpo, chamadas } = await rodar(
                cotacao({ cep: CEP_FORA, aceitaRetirada: true }),
                { banco },
            )
            assertEquals(resposta.status, 200)
            assertEquals(ids(corpo), ["store-pickup"])
            assertEquals(chamadas.length, 0)
        })
    }
}

Deno.test("só retirada sem entrega fora e sem aceitaRetirada: lista vazia, nunca free-shipping-promo", async () => {
    const banco = bancoFalso({
        config: { ...CONFIG_SO_RETIRO, free_shipping_min: -1 },
        credenciais: [],
        produtos: [{ ...PRODUTO_P1, frete_gratis: true }],
        enderecoDaLoja: ENDERECO,
    })
    const { resposta, corpo, chamadas } = await rodar(
        cotacao({ cep: CEP_FORA, aceitaRetirada: false }),
        { banco },
    )
    assertEquals(resposta.status, 200)
    assertEquals(corpo.options, [])
    assertEquals(chamadas.length, 0)
})

Deno.test("controle: loja que ENTREGA para fora SEM transportadora ligada continua oferecendo free-shipping-promo", async () => {
    for (const credenciais of [[], [linhaLigados([])]]) {
        const banco = bancoFalso({
            config: {
                local_delivery_enabled: true,
                local_delivery_days: 1,
                shipping_coverage: "national",
                free_shipping_min: -1,
            },
            credenciais,
            produtos: [{ ...PRODUTO_P1, frete_gratis: true }],
        })
        const { resposta, corpo, chamadas } = await rodar(
            cotacao({ cep: CEP_FORA, aceitaRetirada: true }),
            { banco },
        )
        assertEquals(resposta.status, 200)
        assertEquals(ids(corpo), ["free-shipping-promo"])
        assertEquals(corpo.options[0].price, 0)
        assertEquals(corpo.cotacaoIncompleta, false)
        assertEquals(chamadas.length, 0)
    }
})

Deno.test("controle: 'só retiro' COM transportadora ligada continua oferecendo free-shipping-promo + store-pickup", async () => {
    for (const credenciais of [[LINHA_SF], [LINHA_SF, linhaLigados(["superfrete"])]]) {
        const banco = bancoFalso({
            config: { ...CONFIG_SO_RETIRO, free_shipping_min: -1 },
            credenciais,
            produtos: [{ ...PRODUTO_P1, frete_gratis: true }],
            enderecoDaLoja: ENDERECO,
        })
        const { resposta, corpo, chamadas } = await rodar(
            cotacao({ cep: CEP_FORA, aceitaRetirada: true }),
            { banco },
        )
        assertEquals(resposta.status, 200)
        assertEquals(ids(corpo), ["free-shipping-promo", "store-pickup"])
        assertEquals(corpo.cotacaoIncompleta, false)
        assertEquals(chamadas.length, 0)
    }
})
