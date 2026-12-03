// ============================================================================
// Edge function credenciais-mercado-pago — peça 20 (14/09/2026).
//
// O LOJISTA CADASTRA AS CHAVES DELE do Mercado Pago na tela de Ajustes
// (grupo "Pagamentos", seção "Mercado Pago") sem depender de ninguém de
// fora: esta function GUARDA, ESCONDE e TESTA as chaves que ele colar.
//
// A FICHA DA LOJA (tarefa mp-3, 15/09/2026) — por que esta function mexe em
// store_config: o checkout do cliente só mostra PIX quando a ficha pública
// da loja (lida de v_store_config pelo porteiro, ver
// src/config/configuracaoDaLoja.ts) traz `pagamento_online = true` E
// `mp_public_key` preenchida. Chave cadastrada aqui sem essas duas colunas é
// tela dizendo "salvo" e cliente sem forma de pagar. Essas colunas só aceitam
// escrita com o claim service_role (trigger
// dominio_publico_so_muda_pela_frota, migrations 20261140000000 e
// 20261150000000) — e esta function é exatamente quem tem esse claim e já
// está trancada por admin. Por isso:
//   * `salvar` PUBLICA a Public Key na ficha (store_config.mp_public_key);
//     se a ficha recusar, o lojista OUVE isso — nunca "salvo" calado.
//   * `ligar_pix` / `desligar_pix` acendem e apagam `pagamento_online`, e
//     ligar exige teste de conexão bem-sucedido (ver a ação, abaixo).
//
// O PIX SÓ ACENDE COM A LOJA INTEIRA (tarefa mp-8, 16/09/2026):
//   * `ligar_pix` publica a Public Key no MESMO update que acende — e recusa
//     com 409 se o registro não tiver Public Key em formato válido.
//   * `salvar` com credencial NOVA (token ou Public Key) desliga o PIX no
//     mesmo update e conta isso na resposta (`pix_desligado` + `aviso`);
//     re-salvar sem trocar credencial não derruba quem está vendendo.
//   * O carimbo de auditoria do liga (pix_ligado_em/pix_ligado_por) tem
//     try/catch próprio: falhou, sai 200 com `aviso` — a verdade é a ficha,
//     e "falhou" com o PIX aceso faz o lojista ligar duas vezes.
//   * Escrita na ficha sem linha afetada é RECUSA, não sucesso (o UPDATE pede
//     `select('id')`): ficha ausente vira 500 honesto, nunca "salvo" calado.
//   * (30/09/2026) `ligar_pix` também recusa com 409 quando a loja não salvou
//     a Chave de notificações (assinatura do webhook) — o criar-pagamento
//     recusa PIX sem ela, e o interruptor aceso viraria erro no fim da
//     compra. Só a chave da PRÓPRIA loja conta (não a MP_WEBHOOK_SECRET do
//     ambiente). `desligar_pix` segue sempre permitido; `salvar` não mudou.
//
// SOBRAS DAS REVISÕES (tarefa mp-10, 16/09/2026):
//   * `salvar` escreve a FICHA antes do REGISTRO (era o contrário): se a
//     ficha recusar, a credencial anterior (a que está vendendo de verdade)
//     continua intacta, em vez de já trocada com o PIX aceso na chave velha.
//   * Ficha AUSENTE (zero linha, sem `error`) tem recado PRÓPRIO — "fale com
//     o suporte", nunca "tente de novo" (nenhum retry cria a linha sozinho).
//   * `avisos.join(" ")` normaliza cada frase para terminar em ponto antes de
//     juntar — sem isso, dois avisos grudavam sem separação de leitura.
//
// LIBERAÇÃO AUTOMÁTICA DO PAGAMENTO PELO APP (30/09/2026, pedido do dono: "a
// partir do momento que ela cola lá, webhook dela, ela já libera... tem que
// ser assim pra todo mundo"): `store_config.pagamento_online` (que cobre PIX
// E cartão pelo app) deixou de ser um interruptor que o lojista liga à mão.
//   * ALVO = as três chaves salvas (Public Key válida, Access Token e Chave
//     de notificações da PRÓPRIA loja) E o último teste de conexão passou E o
//     lojista NÃO pausou. Falta qualquer uma -> desliga sozinho. A lista do
//     que falta sai de `faltasParaReceber` (pura, ordem fixa) e viaja para a
//     tela em `faltando`; a pausa NÃO é falta, é o campo `pausado`.
//   * `salvar`: se alguma credencial mudou (Access Token novo, Public Key
//     diferente ou Chave de notificações nova), o TESTE DE CONEXÃO RODA NA
//     HORA, ANTES de escrever qualquer coisa — com o token novo em claro, ou
//     o salvo decifrado. Credencial nova só fica ligada se o teste DELA
//     passou (substitui o "credencial nova desliga" da mp-8). Erro de rede no
//     teste = `conectado: false` (não liga; a resposta manda tocar em
//     Testar). Re-salvar sem mudar nada não testa nem mexe no estado. A ordem
//     mp-10 segue: ficha (Public Key + `pagamento_online` quando muda) antes
//     do registro.
//   * `testar`: grava o resultado e RECONCILIA — liga se tudo passou e não
//     está pausado; desliga se o teste falhou. (02/12/2026) "Falhou" é só chave
//     RECUSADA de verdade (401/403 duas vezes seguidas, ~3 s entre elas). Se o
//     Mercado Pago apenas NÃO RESPONDEU (tempo, rede, 429, 5xx, resposta torta)
//     nada é gravado nem desligado: 503 com `erro` em português simples. Só escreve na ficha quando o
//     estado muda. Se o invariante LOJA_SEM_FORMA_DE_PAGAMENTO recusar o
//     desligamento, o teste fica gravado, a ficha fica como estava e a
//     resposta leva `aviso` (200, nunca 500).
//   * Corrida com PAUSAR (revisão de 30/09): o teste chama o Mercado Pago (segundos)
//     entre a leitura e a escrita do registro; `testar` e `salvar` RELEEM o
//     registro logo antes de gravar e herdam a pausa fresca. Se o registro não
//     grava depois de a ficha gravar, a ficha é DEVOLVIDA ao que era.
//   * `ler` é SÓ leitura: nunca liga nem desliga (loja que já existia com o
//     estado antigo só muda quando o lojista salva, testa ou pausa).
//   * `desligar_pix` virou PAUSAR (mesmo nome, compatibilidade): ficha
//     primeiro, e só se ela aceitar a pausa é gravada no registro
//     (`pagamento_pausado`/`pausado_em`/`pausado_por`, em app_settings — SEM
//     migration). A pausa VENCE salvar e testar. `ligar_pix` virou RETOMAR:
//     recusa com 409 (nada gravado) se faltar alguma chave; senão tira a
//     pausa e reconcilia (registro antes da ficha, para uma falha no meio
//     nunca deixar a ficha ligada com a pausa ainda de pé).
//
// DINHEIRO/CREDENCIAL — as proteções desta function:
//   * Admin-only duas vezes: verify_jwt = true no portão (config.toml) E a
//     porta interna aqui — o admin de AGORA (`_shared/admin-atual.ts`, a
//     mesma do estornar-pagamento): papel 'admin' em profiles E em
//     app_metadata.
//   * TROCAR as chaves é só do DONO da loja (24/11/2026, `dono_da_loja`,
//     `_shared/dono-da-loja.ts`): um administrador NOMEADO que trocasse o
//     Access Token desviaria as vendas para a conta dele. `salvar` (e ação
//     desconhecida) exigem o dono — 403 para o nomeado, 503 se a tabela não
//     puder ser lida (falha nunca libera); loja sem dono cadastrado segue como
//     antes. `ler`, `testar`, `ligar_pix` (retomar) e `desligar_pix` (pausar)
//     seguem abertos a qualquer admin: nenhuma troca a conta que recebe.
//   * O SEGREDO NUNCA VOLTA para o navegador: desta function só sai
//     MÁSCARA ("••••1234") e o resultado do teste. Na ida, entra cifrado.
//   * CIFRAÇÃO NO SERVIDOR: AES-256-GCM (WebCrypto) com chave de 32 bytes
//     da env MP_CHAVES_ENCRYPTION_KEY (base64). A chave de cifra NUNCA
//     mora no banco: o banco (app_settings, RLS só-admin — anônimo não lê
//     nada) guarda ciphertext + iv. Sem a env, salvar e testar falham
//     FECHADOS com recado claro — nada é gravado em claro "para não
//     perder".
//   * NADA DE CHAVE EM LOG: nenhum log recebe token/chave; erros do MP
//     viram recados amigáveis, sem ecoar segredo.
//   * O TESTE DE CONEXÃO roda AQUI DENTRO (GET /users/me do MP, com o
//     fetchComTempo da casa, injetável para teste): a chave real nunca
//     chega ao navegador. O `/users/me` NÃO devolve `live_mode` (medido em
//     25/09/2026) e o prefixo do token sozinho NÃO discrimina ambiente
//     (tokens de produção e de teste hoje nascem APP_USR-). O teste lê as
//     MARCAS da conta (14/10/2026, `classificarAmbienteDaConta`): `tags` com
//     "test_user", e-mail `@testuser.com` ou token `TEST-` = conta de TESTE
//     (aviso para a lojista E, se a loja NÃO declarou o modo de teste
//     `MP_SANDBOX_PAYER_EMAIL`, a falta `chave_de_teste`: o PIX não liga);
//     `tags` sem marca nenhuma = "producao" só
//     como campo interno (é ausência de marca, não prova) — a mensagem e a
//     tela SÓ falam de ambiente quando é "teste"; SEM marca/`tags` não se
//     afirma nada e não há aviso. O e-mail devolvido é só lido: nunca vai
//     para resposta, registro nem log.
//   * app_settings é chave/valor (texto JSON) — NENHUMA migration nesta
//     peça. Public Key NÃO é segredo (é a credencial de frente do MP), e
//     por isso fica em claro no registro.
// ============================================================================

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { adminAtualDaSessao } from "../_shared/admin-atual.ts";
import { conferirDono, lerDonoDaLoja } from "../_shared/dono-da-loja.ts";
import { codigoSeguroDoErro } from "../_shared/erro-seguro.ts";
import { lerJsonLimitado } from "../_shared/ler-json-limitado.ts";
import { BASE_URL_PADRAO, fetchComTempo } from "../_shared/mercadopago.ts";
import {
    chaveDeCifra,
    cifrar,
    CHAVE_SETTINGS,
    decifrar,
    lerRegistroMp,
    type Registro,
    registroTemChaveDeAssinatura,
    type UltimoTeste,
} from "../_shared/credenciais-mp.ts";
import {
    ERRO_CHAVE_PUBLICA_IGUAL_AO_TOKEN_MP,
    ERRO_FORMATO_CHAVE_PUBLICA_MP,
    ERRO_PAR_DE_AMBIENTES_MP,
    FORMATO_CHAVE_PUBLICA_MP,
    parDeAmbienteTrocado,
} from "../_shared/formato-chave-publica-mp.ts";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
};

/**
 * Formato RELAXADO do Access Token: prefixo APP_USR- (produção e teste
 * hoje) ou TEST- (teste legado) + cauda longa. Formato não prova validade —
 * só pega erro de colar pela metade; a validade é do teste de conexão.
 */
const FORMATO_ACCESS_TOKEN = /^(APP_USR|TEST)-[A-Za-z0-9_-]{10,}$/;

/** Teto streaming de leitura do corpo HTTP (32 KiB) — sobra folga para as chaves. */
const LIMITE_CORPO_BYTES = 32 * 1024;
/** Teto explícito de comprimento dos segredos recebidos no `salvar`. */
const COMPRIMENTO_MAXIMO_SEGREDO = 1024;
/** Prazo máximo de cada chamada PostgREST/RPC desta function (evita isolado pendurado). */
const TEMPO_LIMITE_DB_MS = 4_000;
/** Menor orçamento restante aceito antes de iniciar uma chamada ao Mercado Pago. */
const PRAZO_MINIMO_PRIMEIRA_CHAMADA_MS = 2_000;

/**
 * Impõe prazo máximo a uma chamada assíncrona, limpando o timer no `finally`
 * (sem vazamento), absorvendo eventual rejeição tardia após o estouro e
 * opcionalmente disparando `aoEstourar` (ex.: abortar `AbortController`).
 */
function comTempoLimite<T>(
    promessa: PromiseLike<T>,
    ms: number,
    aoEstourar?: () => void,
): Promise<T> {
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const alvo = Promise.resolve(promessa);
    alvo.catch(() => {});
    const estouro = new Promise<never>((_, rejeitar) => {
        relogio = setTimeout(() => {
            rejeitar(new Error("tempo_esgotado"));
            try {
                aoEstourar?.();
            } catch {
                // aborto melhor-esforço
            }
        }, ms);
    });
    return Promise.race([alvo, estouro]).finally(() => {
        clearTimeout(relogio);
    });
}

// O formato do registro e o de UltimoTeste moram no módulo compartilhado
// (quem cobra precisa do MESMO formato que esta tela grava); seguem saindo
// por aqui para quem já importava desta function.
export type { Registro, UltimoTeste };

/**
 * O registro de app_settings mais o carimbo de auditoria do liga/desliga do
 * PIX. Fica AQUI, e não no módulo compartilhado, porque só esta tela liga e
 * desliga o PIX — quem cobra (criar-pagamento, webhook) não olha o carimbo.
 */
type RegistroComPix = Registro & {
    pix_ligado_em?: string | null;
    pix_ligado_por?: string | null;
    /** O lojista PAUSOU o pagamento pelo app: vence o automático até "Retomar". */
    pagamento_pausado?: boolean;
    pausado_em?: string | null;
    pausado_por?: string | null;
};

/**
 * O que ainda impede a loja de receber pelo app. A ORDEM é a da tela e a do
 * recado de `ligar_pix` (a primeira falta é a que o recado cita).
 */
export type Falta =
    | "public_key"
    | "access_token"
    | "chave_notificacoes"
    | "teste"
    | "chave_de_teste";

/**
 * Lista, em ordem fixa, o que falta para a loja receber pelo app (30/09/2026).
 * Função PURA, sem I/O: `ler`, `salvar`, `testar` e `retomar` respondem a
 * mesma pergunta pelo mesmo lugar (duas cópias divergem calado, com dinheiro
 * em cima). A pausa NÃO é falta — é decisão do lojista, campo à parte.
 *
 * "Tem chave de notificações" é a definição ÚNICA de quem cobra
 * (`registroTemChaveDeAssinatura`): só a da PRÓPRIA loja conta.
 *
 * `chave_de_teste` (14/10/2026): o último teste conectou, a conta é
 * RECONHECIDAMENTE de teste (`ambiente === "teste"`, sinal positivo) e a loja
 * NÃO declarou o modo de teste (`MP_SANDBOX_PAYER_EMAIL`, lido FORA daqui e
 * passado em `modoDeTesteDeclarado`). Com chave de teste e e-mail real o
 * `criar-pagamento` recusa toda cobrança (502 sem `terminal`): ligar o PIX
 * assim é a cliente presa em "Tentar de novo". SÓ `=== false` bloqueia —
 * produção, sem marca (`null`), modo declarado e parâmetro omitido nunca
 * viram falta (falso positivo derrubaria o PIX de loja boa).
 */
export function faltasParaReceber(
    registro: RegistroComPix | null | undefined,
    modoDeTesteDeclarado?: boolean,
): Falta[] {
    const faltas: Falta[] = [];
    if (!FORMATO_CHAVE_PUBLICA_MP.test(String(registro?.public_key ?? "").trim())) {
        faltas.push("public_key");
    }
    if (!(registro?.token_cifrado && registro?.token_iv)) {
        faltas.push("access_token");
    }
    if (!registroTemChaveDeAssinatura(registro)) {
        faltas.push("chave_notificacoes");
    }
    if (registro?.ultimo_teste?.conectado !== true) {
        faltas.push("teste");
    } else if (
        registro.ultimo_teste.ambiente === "teste" &&
        modoDeTesteDeclarado === false
    ) {
        faltas.push("chave_de_teste");
    }
    return faltas;
}

/** O que sai para a tela — JAMAIS ciphertext nem segredo. */
export type RespostaLer = {
    configurado: boolean;
    public_key: string | null;
    mascara_token: string | null;
    mascara_webhook: string | null;
    ultimo_teste: UltimoTeste | null;
    atualizado_em: string | null;
    /** `store_config.pagamento_online` — o PIX está aceso para o cliente? */
    pix_ligado: boolean;
    /** A ficha da loja já carrega ESTA Public Key (e não outra, nem nenhuma). */
    public_key_na_loja: boolean;
    /** O que ainda falta para receber pelo app (vazio = tudo pronto). */
    faltando: Falta[];
    /** O lojista pausou o pagamento pelo app (vence o automático). */
    pausado: boolean;
};

/** A parte da ficha pública da loja que esta tela precisa enxergar. */
type FichaDaLoja = {
    pagamento_online: boolean;
    mp_public_key: string | null;
};

const json = (corpo: unknown, status: number): Response =>
    new Response(JSON.stringify(corpo), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

/**
 * O projeto está migrando das chaves legadas para as novas
 * (publishable/secret). MESMA cópia do estornar-pagamento: lê a nova e
 * cai para a legada.
 */
function readKey(newVar: string, legacyVar: string): string {
    try {
        const parsed = JSON.parse(Deno.env.get(newVar) ?? "{}");
        if (parsed?.default) return parsed.default;
    } catch {
        // variável ausente ou JSON inválido — segue para o fallback
    }
    return Deno.env.get(legacyVar) ?? "";
}

/**
 * Verifica se quem chamou é admin AGORA e devolve o UID dele (null = não é
 * admin) — o uid fica carimbado em `pix_ligado_por`, porque ligar o PIX é ato
 * de dinheiro. A regra mora em `_shared/admin-atual.ts` (auditoria L3,
 * 12/10/2026), a MESMA de `estornar-pagamento` e do `cancelar` da
 * `criar-pagamento`: sessão validada no Auth e papel 'admin' em
 * `profiles.role` E em `app_metadata.role`. Papéis contraditórios (rebaixado
 * em uma fonte só) não mexem nas chaves de pagamento.
 */
async function uidDoAdmin(
    authHeader: string | null,
    supabaseUrl: string,
    serviceRoleKey: string,
    fetchImpl?: typeof fetch,
): Promise<string | null> {
    return await adminAtualDaSessao(authHeader, {
        url: supabaseUrl,
        chavePublica: readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"),
        chaveDeServico: serviceRoleKey,
        fetchImpl,
        rotulo: "[credenciais-mp]",
    });
}

// As primitivas de cifra (chaveDeCifra/cifrar/decifrar, AES-256-GCM do
// WebCrypto) saíram daqui para ../_shared/credenciais-mp.ts na tarefa mp-1:
// quem GRAVA o segredo (esta tela) e quem o LÊ na hora de cobrar
// (criar-pagamento, webhook, reconciliar, estornar) têm de usar exatamente a
// mesma cifra — duas cópias divergem calado e o dinheiro para de entrar.

/** Só o rabo da chave — o suficiente para o lojista reconhecer qual colou. */
function mascaraDe(segredo: string): string {
    return `••••${segredo.slice(-4)}`;
}

/**
 * Garante que a frase termine em pontuação (mp-10): `avisos.join(" ")`
 * gruda a frase seguinte sem espaço de leitura quando a anterior não
 * termina em ponto — "...de verdadeO PIX está ligado..." em vez de duas
 * frases. Idempotente: frase que já termina em `.`/`!`/`?` sai igual.
 */
function comPontoFinal(frase: string): string {
    const limpa = frase.trim();
    return /[.!?]$/.test(limpa) ? limpa : `${limpa}.`;
}

// ── app_settings (via supabase client injetável) ─────────────────────────

async function gravarRegistro(
    supabase: any,
    registro: Registro,
    tempoMs: number = TEMPO_LIMITE_DB_MS,
): Promise<void> {
    const { error } = await comTempoLimite<{ error?: { code?: unknown } | null }>(
        supabase
            .from("app_settings")
            .upsert(
                {
                    key: CHAVE_SETTINGS,
                    value: JSON.stringify(registro),
                    updated_at: new Date().toISOString(),
                },
                { onConflict: "key" },
            ),
        tempoMs,
    );
    if (error) {
        throw Object.assign(
            new Error("storage_escrita"),
            typeof error?.code === "string" ? { code: error.code } : {},
        );
    }
}

// ── store_config: a ficha que o checkout do cliente lê (linha única id = 1) ─

/** Lê a ficha da loja. Erro de banco vira `storage_` — o catch traduz. */
async function lerFichaDaLoja(
    supabase: any,
    tempoMs: number = TEMPO_LIMITE_DB_MS,
): Promise<FichaDaLoja> {
    const { data, error } = await comTempoLimite<{
        data?: { pagamento_online?: unknown; mp_public_key?: string | null } | null;
        error?: { code?: unknown } | null;
    }>(
        supabase
            .from("store_config")
            .select("pagamento_online, mp_public_key")
            .eq("id", 1)
            .maybeSingle(),
        tempoMs,
    );
    if (error) {
        throw Object.assign(
            new Error("storage_leitura_loja"),
            typeof error?.code === "string" ? { code: error.code } : {},
        );
    }
    return {
        pagamento_online: data?.pagamento_online === true,
        mp_public_key: data?.mp_public_key ?? null,
    };
}

/**
 * Escreve na ficha da loja. Devolve a mensagem da recusa (ou null quando deu
 * certo) em vez de estourar: quem chama precisa dizer ao lojista O QUE ficou
 * pela metade — "não consegui ligar o PIX" é recado diferente de "a ficha
 * nem existe, chame o suporte" (`mensagemDeRecusaDaFicha`, abaixo), e o
 * genérico do catch confundiria os dois.
 *
 * O `.select("id")` não é enfeite (mp-8): sem ele, UPDATE que não achou a
 * linha id = 1 volta SEM error e com zero linha afetada — ficha inexistente
 * (banco novo) ou RLS/trigger recusando calado passariam por "publicado", e a
 * tela diria "salvo" com o cliente sem PIX. Zero linha é recusa.
 */
/**
 * Zero linha afetada SEM `error` (mp-10): o comentário desta function já
 * explicava a causa real — banco novo sem a linha `id = 1` (RLS/trigger
 * recusando calado devolve `error`, tratado acima). É esse texto exato que
 * `mensagemDeRecusaDaFicha` reconhece para trocar "tente de novo" (promessa
 * vazia — tentar de novo não cria a linha) por "fale com o suporte".
 */
const FICHA_NAO_EXISTE = "a ficha da loja (store_config id=1) não existe";

/**
 * `error.message` EXATO que a trigger `store_config_exige_forma_de_pagamento`
 * (migration 20261174000000) devolve quando um UPDATE deixaria a loja sem
 * NENHUMA forma de pagamento (nem na entrega, nem pelo app) — RAISE
 * EXCEPTION sem texto em português: a trigger é fonte única do INVARIANTE,
 * a tradução amigável mora aqui (mesmo desenho da FICHA_NAO_EXISTE acima).
 * `escreverNaFichaDaLoja` só devolve `error.message` (nunca `error.code`),
 * então o código tem de viajar como o próprio texto da mensagem — ver o
 * comentário da migration (achado A8 do crítico de desenho, 25/09/2026).
 */
const LOJA_SEM_FORMA_DE_PAGAMENTO = "LOJA_SEM_FORMA_DE_PAGAMENTO";

function codigoSeguroDaRecusaDaFicha(recusa: string): string {
    if (recusa === FICHA_NAO_EXISTE) return "ficha_inexistente";
    if (recusa === LOJA_SEM_FORMA_DE_PAGAMENTO) return LOJA_SEM_FORMA_DE_PAGAMENTO;
    if (recusa === "tempo_esgotado") return "tempo_esgotado";
    return "recusado";
}

async function escreverNaFichaDaLoja(
    supabase: any,
    campos: Partial<FichaDaLoja>,
    tempoMs: number = TEMPO_LIMITE_DB_MS,
): Promise<string | null> {
    let resposta: { data?: unknown; error?: { message?: unknown } | null };
    try {
        resposta = await comTempoLimite(
            supabase
                .from("store_config")
                .update(campos)
                .eq("id", 1)
                .select("id"),
            tempoMs,
        );
    } catch (err) {
        return codigoSeguroDoErro(err);
    }
    if (resposta.error) return String(resposta.error.message ?? "recusado");
    if (!Array.isArray(resposta.data) || resposta.data.length === 0) {
        return FICHA_NAO_EXISTE;
    }
    return null;
}

/**
 * Traduz a recusa da ficha para o recado do lojista (mp-10). Ficha AUSENTE
 * é caso de suporte (nenhum retry cria a linha `id = 1` sozinho — prometer
 * "tente de novo" é mentira). A recusa do invariante de forma de pagamento
 * (LOJA_SEM_FORMA_DE_PAGAMENTO) usa o recado ESPECÍFICO de quem chamou —
 * desligar o PIX e trocar as chaves do MP explicam o mesmo invariante com
 * palavras diferentes (25/09/2026, achado B2 do crítico de desenho); sem
 * `mensagemSemFormaDePagamento`, cai no `mensagemPadrao` de quem chamou (não
 * quebra chamador nenhum que ainda não previu este caso). Qualquer outra
 * recusa (RLS/trigger desconhecida) também usa o recado padrão de quem
 * chamou, que já sabe o que ficou pela metade.
 */
function mensagemDeRecusaDaFicha(
    recusa: string,
    mensagemPadrao: string,
    mensagemSemFormaDePagamento?: string,
): string {
    if (recusa === FICHA_NAO_EXISTE) {
        return "A ficha da loja (store_config id=1) não existe. Isto não se resolve tentando de novo — fale com o suporte.";
    }
    if (recusa === LOJA_SEM_FORMA_DE_PAGAMENTO && mensagemSemFormaDePagamento) {
        return mensagemSemFormaDePagamento;
    }
    return mensagemPadrao;
}

/**
 * A Public Key da ficha só "confere" quando existe dos DOIS lados e é a
 * mesma: ficha vazia, ou ficha com a chave de outra loja, é exatamente o
 * caso em que o cliente não vê PIX — a tela precisa poder contar isso.
 */
function publicKeyNaLoja(
    registro: RegistroComPix | null,
    ficha: FichaDaLoja,
): boolean {
    return FORMATO_CHAVE_PUBLICA_MP.test(String(registro?.public_key ?? "").trim()) &&
        ficha.mp_public_key === registro?.public_key;
}

function respostaLer(
    registro: RegistroComPix | null,
    ficha: FichaDaLoja,
    modoDeTesteDeclarado: boolean,
): RespostaLer {
    const faltando = faltasParaReceber(registro, modoDeTesteDeclarado);
    const pausado = registro?.pagamento_pausado === true;
    const public_key_na_loja = publicKeyNaLoja(registro, ficha);
    if (!registro) {
        return {
            configurado: false,
            public_key: null,
            mascara_token: null,
            mascara_webhook: null,
            ultimo_teste: null,
            atualizado_em: null,
            pix_ligado: ficha.pagamento_online,
            public_key_na_loja,
            faltando,
            pausado,
        };
    }
    return {
        configurado: Boolean(registro.token_cifrado),
        public_key: faltando.includes("public_key") ? null : registro.public_key,
        mascara_token: registro.mascara_token,
        mascara_webhook: registro.mascara_webhook,
        ultimo_teste: registro.ultimo_teste,
        atualizado_em: registro.atualizado_em,
        pix_ligado: ficha.pagamento_online,
        public_key_na_loja,
        faltando,
        pausado,
    };
}

// ── O teste de conexão (usado por `testar` e pelo `salvar`) ────────────────

/** O resultado do teste + se o MP nem chegou a responder direito. */
type ResultadoDoTeste = {
    ultimoTeste: UltimoTeste;
    /**
     * O MP não respondeu como esperado (rede caiu, tempo esgotado, status
     * inesperado): tentar de novo pode resolver. Falso quando o MP RECUSOU a
     * chave (401/403) — aí repetir não adianta, a chave é que está errada.
     */
    semResposta: boolean;
};

/**
 * A chamada ao Mercado Pago (injetável em teste). O 3º parâmetro é o prazo
 * desta chamada em ms; sem ele vale o padrão da casa (`TEMPO_LIMITE_MS`, 15 s).
 */
type BuscarNoMp = (
    url: string,
    init?: RequestInit,
    tempoMs?: number,
) => Promise<Response>;

/** Marca de "o corpo do 200 não era JSON" (ver `executarTesteDeConexao`). */
const SEM_JSON = Symbol("sem-json");

/** Qual marca da conta provou que ela é de teste (só para o log, nunca o valor). */
type MarcaDeTeste = "prefixo" | "tag" | "email";

/** O ambiente da conta + qual marca decidiu (null quando o ambiente é null ou "produção"). */
type AmbienteDaConta = {
    ambiente: "teste" | "producao" | null;
    marca: MarcaDeTeste | null;
};

/** E-mail que o Mercado Pago dá às contas de teste (`@testuser.com`, fim do texto: `.com.br` não conta). */
const EMAIL_DE_CONTA_DE_TESTE = /@testuser\.com$/i;
/** Apelido que o Mercado Pago dá às contas de teste: `TESTUSER` + dígitos. */
const APELIDO_DE_CONTA_DE_TESTE = /^TESTUSER\d+$/i;

/**
 * Lê as MARCAS da resposta de `GET /users/me` (14/10/2026). O endpoint NÃO
 * devolve `live_mode` (medido em 25/09/2026); o que ele traz de uma conta de
 * TESTE: `tags` (lista) com "test_user", e-mail `...@testuser.com` e apelido
 * `TESTUSER<dígitos>`. Regra, só com SINAL POSITIVO (loja boa nunca é
 * alarmada por falta de sinal):
 *   - "teste": o token começa com `TEST-`, OU `tags` é lista e inclui
 *     "test_user", OU o e-mail termina em `@testuser.com`.
 *   - "producao": `tags` É lista, nenhuma marca de teste, e o apelido não é
 *     `TESTUSER<dígitos>`.
 *   - null: qualquer outro caso (sem `tags`, formato inesperado, resposta que
 *     nem é objeto) — não se afirma nada.
 * O e-mail é só LIDO aqui: nunca é guardado, devolvido nem registrado em log.
 */
function analisarAmbienteDaConta(
    dadosDoUsersMe: unknown,
    token: string,
): AmbienteDaConta {
    if (token.startsWith("TEST-")) return { ambiente: "teste", marca: "prefixo" };
    if (
        typeof dadosDoUsersMe !== "object" || dadosDoUsersMe === null ||
        Array.isArray(dadosDoUsersMe)
    ) {
        return { ambiente: null, marca: null };
    }
    const dados = dadosDoUsersMe as Record<string, unknown>;
    const tags = Array.isArray(dados.tags) ? dados.tags : null;
    if (tags?.includes("test_user")) return { ambiente: "teste", marca: "tag" };
    if (
        typeof dados.email === "string" &&
        EMAIL_DE_CONTA_DE_TESTE.test(dados.email.trim())
    ) {
        return { ambiente: "teste", marca: "email" };
    }
    const apelidoDeTeste = typeof dados.nickname === "string" &&
        APELIDO_DE_CONTA_DE_TESTE.test(dados.nickname);
    if (tags !== null && !apelidoDeTeste) {
        return { ambiente: "producao", marca: null };
    }
    return { ambiente: null, marca: null };
}

/** Só o ambiente (ver `analisarAmbienteDaConta`): "teste" | "producao" | null. */
export function classificarAmbienteDaConta(
    dadosDoUsersMe: unknown,
    token: string,
): "teste" | "producao" | null {
    return analisarAmbienteDaConta(dadosDoUsersMe, token).ambiente;
}

/**
 * GET /users/me do MP com o token em claro (só existe em memória aqui dentro).
 * As mensagens são as do `testar` de sempre — o corpo saiu de lá para o
 * `salvar` reaproveitar (30/09/2026), sem duas cópias das frases. `buscar` é
 * a costura injetável de teste.
 */
async function executarTesteDeConexao(
    token: string,
    buscar: BuscarNoMp,
    tempoMs?: number,
): Promise<ResultadoDoTeste> {
    let conectado = false;
    let semResposta = false;
    let mensagem: string;
    let ambiente: "producao" | "teste" | null = null;
    let conta: string | null = null;
    let contaId: string | null = null;
    try {
        const resposta = await buscar(`${BASE_URL_PADRAO}/users/me`, {
            headers: { Authorization: `Bearer ${token}` },
            redirect: "manual",
        }, tempoMs);
        if (resposta.status === 200) {
            // 200 com corpo que NÃO é JSON (proxy, página de erro, corpo
            // cortado): não prova a chave nem a recusa -> "não sei", nunca
            // "conectado" (02/12/2026). Corpo JSON sem os campos de sempre
            // segue valendo como conectado.
            const dados = await resposta.json().catch(() => SEM_JSON);
            if (dados === SEM_JSON) {
                throw Object.assign(
                    new Error("resposta 200 do Mercado Pago sem JSON legível"),
                    { code: "resposta_sem_json" },
                );
            }
            conectado = true;
            // `GET /users/me` do MP (medido 25/09/2026) não devolve
            // `live_mode` — o struct oficial do SDK Go do MP para
            // esse endpoint só tem id/nickname/first_name/last_name/
            // country_id/email/site_id. O ambiente sai das MARCAS da conta
            // (`analisarAmbienteDaConta`); sem sinal positivo `ambiente` é
            // null e a mensagem NÃO pode afirmar "de teste" nem "de
            // produção" — dizia "de teste" até para credencial de
            // PRODUÇÃO.
            const analise = analisarAmbienteDaConta(dados, token);
            ambiente = analise.ambiente;
            conta = typeof dados.nickname === "string" ? dados.nickname : null;
            contaId = idDaConta(dados);
            // O log diz o ambiente e QUAL marca decidiu — nunca o e-mail.
            console.log(
                `[credenciais-mp] ambiente da conta: ${
                    ambiente ?? "indeterminado"
                }${analise.marca ? ` (marca: ${analise.marca})` : ""}`,
            );
            // Só "teste" fala de ambiente: é a única afirmação com sinal
            // POSITIVO. "producao" é só a AUSÊNCIA de marca de teste — conta
            // de teste sem a etiqueta `test_user` passaria por produção, e
            // "no ambiente de produção" (e o quadro verde da tela) seria
            // mentira. A frase neutra é a da base, a mesma do ambiente null.
            mensagem = conta
                ? ambiente === "teste"
                    ? `Conectado! Conta "${conta}" no ambiente de teste.`
                    : `Conectado! Conta "${conta}".`
                : "Conectado ao Mercado Pago!";
        } else if (resposta.status === 401 || resposta.status === 403) {
            mensagem =
                "O Mercado Pago recusou a chave: o Access Token está errado, expirou ou veio incompleto. Cole a chave de novo e salve.";
        } else {
            semResposta = true;
            mensagem =
                "O Mercado Pago não respondeu como esperado agora. Tente de novo em instantes.";
        }
    } catch (err) {
        // A causa vai para os Registros da function de forma fechada (só o
        // código/nome seguro, nunca err.message nem payload bruto que possa
        // ecoar token). Quem não alcançou o Mercado Pago foi ESTE servidor,
        // não o navegador do lojista — a frase agora diz isso.
        console.error(
            "[credenciais-mp] teste de conexão: a chamada a api.mercadopago.com falhou:",
            codigoSeguroDoErro(err),
        );
        semResposta = true;
        // Sem nome de erro nem de function na tela: a lojista não tem onde abrir
        // os registros, e a frase fica gravada em `ultimo_teste`. A causa
        // técnica está no console.error acima.
        mensagem =
            "Não consegui falar com o Mercado Pago agora. Tente de novo em instantes.";
    }
    return {
        ultimoTeste: {
            quando: new Date().toISOString(),
            conectado,
            mensagem,
            ambiente,
            conta,
            conta_id: contaId,
        },
        semResposta,
    };
}

/**
 * ORÇAMENTO DE TEMPO do "Testar conexão" (02/12/2026): a tela espera 20 s e,
 * se estourar, RELÊ o estado antes de o servidor terminar — podia mostrar
 * "ligado" com a loja já desligada. Por isso o teste INTEIRO (1ª chamada +
 * espera + 2ª chamada) cabe em 14 s, e cada prazo sai deste orçamento (nunca
 * números soltos):
 *   - a 2ª chamada recebe o que SOBRA do orçamento (no máximo 8 s) e, se sobrar
 *     menos que o mínimo, a recusa NÃO é confirmada: vira "não sei";
 *   - a 1ª chamada recebe o orçamento menos a espera e menos o mínimo da 2ª
 *     (14 - 3 - 4 = 7 s), para sempre sobrar tempo de confirmar um 401.
 * Tempo esgotado em qualquer chamada é "não sei": nada muda.
 */
const ORCAMENTO_DO_TESTAR_MS = 14_000;
/** Espera entre as duas tentativas que confirmam uma chave recusada. */
const ESPERA_ENTRE_RECUSAS_MS = 3000;
const PRAZO_MINIMO_DA_CONFERENCIA_MS = 4000;
const PRAZO_MAXIMO_DA_CONFERENCIA_MS = 8000;
const PRAZO_DA_PRIMEIRA_TENTATIVA_MS = ORCAMENTO_DO_TESTAR_MS -
    ESPERA_ENTRE_RECUSAS_MS - PRAZO_MINIMO_DA_CONFERENCIA_MS;

/** Espera de verdade; os testes injetam um `esperar` que não demora. */
const esperarMs = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

/**
 * O recado quando o Mercado Pago não deu resposta CONCLUSIVA ao "Testar
 * conexão" (tempo esgotado, rede, 429, 5xx, resposta torta, ou a conferência da
 * recusa que não fechou). Em português simples, sem nome de erro, sem token.
 */
const MENSAGEM_TESTE_SEM_RESPOSTA =
    "Não conseguimos falar com o Mercado Pago agora. Seu pagamento ficou como estava. Tente de novo em alguns minutos.";

/**
 * As credenciais (tudo que o "Testar conexão" NÃO pode regravar por cima) são as
 * mesmas nos dois registros? Token, Public Key e Chave de notificações, com o
 * iv da cifra: salvar de novo, até o mesmo token, muda o iv e conta como mudança
 * (o teste só pede para tocar de novo).
 */
function mesmasCredenciais(
    a: RegistroComPix | null | undefined,
    b: RegistroComPix | null | undefined,
): boolean {
    const igual = (x: string | null | undefined, y: string | null | undefined) =>
        (x ?? null) === (y ?? null);
    return igual(a?.public_key, b?.public_key) &&
        igual(a?.token_cifrado, b?.token_cifrado) &&
        igual(a?.token_iv, b?.token_iv) &&
        igual(a?.webhook_cifrado, b?.webhook_cifrado) &&
        igual(a?.webhook_iv, b?.webhook_iv);
}

/** O mesmo caso, na hora de SALVAR com o token que já estava salvo (D1). */
const MENSAGEM_SALVAR_SEM_RESPOSTA =
    "Não conseguimos falar com o Mercado Pago agora, então não salvei as alterações. Seu pagamento ficou como estava. Tente salvar de novo em alguns minutos.";

/** As chaves mudaram durante o teste: o resultado era da chave antiga (A2). */
const MENSAGEM_CHAVES_MUDARAM_NO_TESTE =
    "As chaves foram alteradas enquanto testávamos, então não guardei este resultado e o pagamento ficou como estava. Toque em Testar conexão de novo.";

/** As chaves mudaram enquanto o `salvar` testava: o salvamento do outro admin não se perde (T2). */
const MENSAGEM_CHAVES_MUDARAM_SALVANDO =
    "As chaves foram alteradas por outra pessoa enquanto testávamos, então não salvei nada e o pagamento ficou como estava. Confira as chaves nesta tela e salve de novo.";

/**
 * O teste do botão "Testar conexão" (02/12/2026). Mexe em DINHEIRO: o resultado
 * liga e desliga o pagamento pelo app da loja, e por isso só uma chave
 * RECUSADA DE VERDADE pode desligar. A régua é a mesma da checagem proativa
 * da chave: 401/403 duas vezes seguidas na mesma tentativa, com ~3 s entre
 * elas (uma recusa isolada pode ser engano do Mercado Pago).
 *   - 200 (qualquer tentativa)        -> conectado.
 *   - 401/403 e de novo 401/403       -> recusada: `conectado: false`, desliga.
 *   - qualquer "não sei" (tempo, rede, 429, 5xx, resposta torta), seja na
 *     primeira ou na segunda tentativa -> `semResposta: true`: quem chama NÃO
 *     grava nada nem mexe na ficha.
 * O "não sei" nunca é repetido: o Mercado Pago já mostrou que está instável.
 */
async function testarConfirmandoARecusa(
    token: string,
    buscar: BuscarNoMp,
    esperar: (ms: number) => Promise<void>,
    relogio: () => number,
    orcamentoMs: number = ORCAMENTO_DO_TESTAR_MS,
): Promise<ResultadoDoTeste> {
    const inicio = relogio();
    const limiteOrcamento = Number.isFinite(orcamentoMs) ? orcamentoMs : 0;
    if (limiteOrcamento < PRAZO_MINIMO_PRIMEIRA_CHAMADA_MS) {
        return {
            ultimoTeste: {
                quando: new Date().toISOString(),
                conectado: false,
                mensagem:
                    "Não consegui falar com o Mercado Pago agora. Tente de novo em instantes.",
                ambiente: null,
                conta: null,
                conta_id: null,
            },
            semResposta: true,
        };
    }
    const primeiro = await executarTesteDeConexao(
        token,
        buscar,
        Math.min(PRAZO_DA_PRIMEIRA_TENTATIVA_MS, limiteOrcamento),
    );
    if (primeiro.ultimoTeste.conectado || primeiro.semResposta) return primeiro;
    // Sem tempo para confirmar: a recusa não foi confirmada, então é "não sei"
    // (e nem se espera à toa).
    const semTempo = { ...primeiro, semResposta: true };
    const sobraAntesDaEspera = limiteOrcamento -
        Math.max(0, relogio() - inicio) - ESPERA_ENTRE_RECUSAS_MS;
    if (sobraAntesDaEspera < PRAZO_MINIMO_DA_CONFERENCIA_MS) return semTempo;
    await esperar(ESPERA_ENTRE_RECUSAS_MS);
    const sobra = limiteOrcamento - Math.max(0, relogio() - inicio);
    if (sobra < PRAZO_MINIMO_DA_CONFERENCIA_MS) return semTempo;
    return await executarTesteDeConexao(
        token,
        buscar,
        Math.min(PRAZO_MAXIMO_DA_CONFERENCIA_MS, sobra),
    );
}

/**
 * O `id` da conta na resposta de `GET /users/me`, em texto (o MP devolve
 * número). Qualquer outra forma vira null: sem id não se afirma conta nenhuma.
 */
function idDaConta(dadosDoUsersMe: unknown): string | null {
    if (typeof dadosDoUsersMe !== "object" || dadosDoUsersMe === null) return null;
    const id = (dadosDoUsersMe as Record<string, unknown>).id;
    if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
        return String(id);
    }
    if (typeof id === "string" && /^\d+$/.test(id.trim())) return id.trim();
    return null;
}

// ── Troca de CONTA com pagamento em aberto (26/11/2026) ──────────────────

/**
 * Recusa a troca do Access Token por o de OUTRA conta do Mercado Pago
 * enquanto a conta atual ainda tem pagamento em aberto. Devolve a resposta da
 * recusa, ou null quando a troca pode seguir.
 *
 * POR QUE: o webhook só aceita a assinatura da chave em vigor e a
 * reconciliação consulta com o token em vigor. Trocar de conta (pessoa física
 * -> empresa) com um PIX (30 min) ou um 3DS de cartão (40 min) aberto na conta
 * antiga deixa esse pagamento sem ninguém para conferir: o aviso da conta
 * antiga leva 401, a consulta com o token novo não acha a cobrança, o pedido
 * expira, o estoque volta à venda e o dinheiro cai na conta antiga sem o aviso
 * de pagamento atrasado (P1).
 *
 * "EM ABERTO" é a fila da própria reconciliação (`pagamentos_a_reconciliar`):
 * exatamente os pedidos que ela ainda vai consultar com o token em vigor — o
 * mesmo critério, num lugar só. A fila esvazia sozinha quando o MP dá a
 * cobrança como terminal (paga, expirada, cancelada).
 *
 * MESMA CONTA = mesmo `id` de `GET /users/me` E mesmo AMBIENTE. O id da conta
 * nova sai do teste de conexão que o `salvar` acabou de rodar (sem chamada
 * nova); o da antiga, do `ultimo_teste.conta_id` gravado (que um teste falho
 * do MESMO token não apaga — `comIdDaContaConhecido`). Com a mesma conta
 * provada assim, nem a fila é consultada.
 *
 * AMBIENTE (revisão Opus, 26/11/2026): a credencial de TESTE (`TEST-`) de uma
 * conta devolve o MESMO id da de produção, e sem chamar o MP não dá para
 * provar que são contas separadas. Conciliar pagamento real com chave de teste
 * é pior que esperar: teste <-> não-teste com fila cheia RECUSA, mesmo id ou
 * não. "Teste" é o mesmo sinal positivo do resto da tela (`ambiente` do teste
 * de conexão, ou o prefixo `TEST-` do token).
 *
 * Com fila cheia e a conta antiga não provada igual, pergunta-se ao MP com o
 * token ANTIGO (`GET /users/me`, a mesma consulta do teste de conexão):
 *   - o MP RECUSA a chave antiga (401/403, revogada ou expirada) -> a troca
 *     SEGUE. Com o token antigo morto ninguém concilia mais nada da fila — nem
 *     a reconciliação, que usa o mesmo token —, então ela não esvazia sozinha
 *     (24 h no PIX, 14 dias no cartão) e recusar só prenderia a loja; a chave
 *     nova é a única que volta a conciliar. Vale para conta diferente também.
 *   - token salvo que o cofre não decifra: mesma regra (ninguém o usa).
 *   - o MP NÃO RESPONDE (rede, tempo, 5xx) -> recusa: falha nunca libera.
 *   - responde com o id -> compara conta e ambiente.
 * Chave NOVA que não se identifica (teste dela falhou) com fila cheia RECUSA.
 *
 * Roda ANTES de qualquer escrita. Primeira configuração e token igual ao
 * salvo nem chegam aqui (quem chama filtra).
 */
async function recusaDaTrocaDeConta(
    supabase: any,
    args: {
        testeDaChaveNova: UltimoTeste | null;
        tokenNovo: string;
        testeDaChaveAntiga: UltimoTeste | null | undefined;
        tokenAntigo: string | null;
        buscar: BuscarNoMp;
        esperar: (ms: number) => Promise<void>;
        relogio: () => number;
        orcamentoRestanteMs: () => number;
        tempoLimiteDbMs: number;
    },
): Promise<Response | null> {
    const contaNova = args.testeDaChaveNova?.conectado === true
        ? args.testeDaChaveNova.conta_id ?? null
        : null;
    const novaEhDeTeste = ehCredencialDeTeste(args.testeDaChaveNova, args.tokenNovo);
    const contaAntigaGravada = args.testeDaChaveAntiga?.conta_id ?? null;
    const antigaGravadaEhDeTeste = ehCredencialDeTeste(
        args.testeDaChaveAntiga,
        args.tokenAntigo,
    );
    // Mesma conta no mesmo ambiente, provada pelo que já está em mãos: nem
    // consulta a fila.
    if (
        contaNova !== null && contaNova === contaAntigaGravada &&
        novaEhDeTeste === antigaGravadaEhDeTeste
    ) {
        return null;
    }

    let fila: unknown;
    let error: unknown;
    try {
        const respostaFila = await comTempoLimite<{ data?: unknown; error?: unknown }>(
            supabase.rpc("pagamentos_a_reconciliar"),
            args.tempoLimiteDbMs,
        );
        fila = respostaFila?.data;
        error = respostaFila?.error;
    } catch (err) {
        console.error(
            "[credenciais-mp] troca de conta: a fila de pagamentos em aberto não pôde ser lida:",
            codigoSeguroDoErro(err),
        );
        return json(
            {
                erro: "Não consegui conferir agora se há pedidos aguardando pagamento na conta atual do Mercado Pago, então nada foi alterado. Tente de novo em instantes.",
            },
            503,
        );
    }
    if (error || !Array.isArray(fila)) {
        console.error(
            "[credenciais-mp] troca de conta: a fila de pagamentos em aberto não pôde ser lida:",
            error ? codigoSeguroDoErro(error) : "resposta_sem_lista",
        );
        return json(
            {
                erro: "Não consegui conferir agora se há pedidos aguardando pagamento na conta atual do Mercado Pago, então nada foi alterado. Tente de novo em instantes.",
            },
            503,
        );
    }
    if (fila.length === 0) return null;

    // "incerta" | "conta" | "ambiente": por que a troca é recusada.
    let motivo: "incerta" | "conta" | "ambiente" | null = null;
    if (contaNova === null) {
        motivo = "incerta";
    } else if (args.tokenAntigo === null) {
        // O cofre não decifra o token salvo: ninguém concilia com ele.
        console.warn(
            "[credenciais-mp] troca de conta liberada com fila cheia: o token salvo não se decifra",
        );
        return null;
    } else {
        // Confirmação dupla de 401/403 dentro do orçamento restante do `salvar`:
        // um 401/403 isolado do MP nunca libera troca de conta com PIX aberto, e
        // orçamento insuficiente falha fechado (`semResposta: true` -> 409).
        const { ultimoTeste: antigo, semResposta } = await testarConfirmandoARecusa(
            args.tokenAntigo,
            args.buscar,
            args.esperar,
            args.relogio,
            args.orcamentoRestanteMs(),
        );
        if (!antigo.conectado && !semResposta) {
            // 401/403 confirmado duas vezes: o MP recusou a chave antiga — ela está morta.
            console.warn(
                `[credenciais-mp] troca de conta liberada com ${fila.length} pedido(s) em aberto: o Mercado Pago recusou o token antigo`,
            );
            return null;
        }
        const contaAntiga = antigo.conectado ? antigo.conta_id ?? null : null;
        if (contaAntiga === null) {
            motivo = "incerta";
        } else if (contaAntiga !== contaNova) {
            motivo = "conta";
        } else if (ehCredencialDeTeste(antigo, args.tokenAntigo) !== novaEhDeTeste) {
            motivo = "ambiente";
        } else {
            return null;
        }
    }

    const quantos = `Há ${fila.length} pedido(s) aguardando pagamento na conta atual do Mercado Pago`;
    // Sem "cancele os pedidos": a fila guarda de propósito o pedido aguardando
    // E cancelado cujo PIX ainda pode ser pago (20261349000000) — cancelar não
    // destrava a troca, e a lojista perderia a venda à toa.
    const espere =
        "Espere esses pagamentos terminarem e troque depois: o PIX sai da conferência quando vence e é conferido (cerca de 1 hora), e um cartão em análise pode levar alguns dias. Nada foi salvo.";
    console.warn(
        `[credenciais-mp] troca de conta recusada: ${fila.length} pedido(s) em aberto; motivo: ${motivo}`,
    );
    return json(
        {
            erro: motivo === "incerta"
                ? `${quantos}, e não consegui confirmar se as chaves novas são da mesma conta. Se trocar agora, esses pagamentos podem não ser mais conferidos pelo app. ${espere}`
                : motivo === "ambiente"
                ? `${quantos}, e as chaves novas são de outro ambiente (teste e produção não se misturam). Se trocar agora, esses pagamentos não seriam mais conferidos pelo app. ${espere}`
                : `${quantos}, e as chaves novas são de outra conta. Se trocar agora, esses pagamentos não seriam mais conferidos pelo app. ${espere}`,
        },
        409,
    );
}

/**
 * A credencial é de TESTE? Só sinal positivo, o mesmo da tela: o prefixo
 * `TEST-` do token ou o `ambiente === "teste"` de um teste de conexão que
 * passou (`analisarAmbienteDaConta`: etiqueta `test_user`, e-mail
 * `@testuser.com`, prefixo). Sem sinal = não é de teste.
 */
function ehCredencialDeTeste(
    teste: UltimoTeste | null | undefined,
    token: string | null,
): boolean {
    if (token?.startsWith("TEST-")) return true;
    return teste?.conectado === true && teste.ambiente === "teste";
}

/**
 * Um teste de conexão do MESMO token que não trouxe o id da conta (falhou, ou o
 * MP não respondeu) não apaga o último id conhecido daquele token: sem isso,
 * um `testar` com a rede fora deixava a loja sem como provar "mesma conta" na
 * próxima troca. NUNCA usar quando o token mudou — o id antigo seria atribuído
 * à chave nova.
 */
function comIdDaContaConhecido(
    teste: UltimoTeste,
    anterior: UltimoTeste | null | undefined,
): UltimoTeste {
    if (teste.conta_id != null || !anterior?.conta_id) return teste;
    return { ...teste, conta_id: anterior.conta_id };
}

// ── A liberação automática: alvo, reconciliação e recados ─────────────────

/** Como a lista de faltas aparece dentro de uma frase do servidor. */
const ROTULO_DA_FALTA: ReadonlyMap<Falta, string> = new Map<Falta, string>([
    ["public_key", "a Public Key"],
    ["access_token", "o Access Token"],
    ["chave_notificacoes", "a Chave de notificações"],
    ["teste", "o teste de conexão"],
    ["chave_de_teste", "trocar as chaves de TESTE pelas de PRODUÇÃO"],
]);

/**
 * O recado do 409 de `ligar_pix` (retomar) para a PRIMEIRA falta. As frases
 * são as de antes da liberação automática (reaproveitadas de propósito).
 */
function recadoDaFalta(falta: Falta): string {
    switch (falta) {
        case "teste":
            return "Teste a conexão com sucesso para voltar a receber pelo app.";
        case "public_key":
            // O Payment Brick do checkout não sobe sem a Public Key: acender
            // o PIX sem ela é o cliente chegando no fim da compra e vendo
            // "Pagamento indisponível".
            return "Salve a Public Key do Mercado Pago para voltar a receber pelo app — sem ela o cliente vê o PIX e trava no fim da compra.";
        case "access_token":
            return "Salve o Access Token do Mercado Pago para voltar a receber pelo app — é a chave que processa os pagamentos.";
        case "chave_notificacoes":
            // O criar-pagamento recusa PIX (409 pixSemChaveDeAssinatura) em
            // loja sem a chave de assinatura do webhook SALVA PELA PRÓPRIA
            // LOJA; a MP_WEBHOOK_SECRET do ambiente não conta.
            return "Cole a Chave de notificações (assinatura secreta do webhook do Mercado Pago) e salve para voltar a receber pelo app — sem ela o cliente escolhe PIX e o pagamento é recusado no fim da compra.";
        case "chave_de_teste":
            // O mesmo texto do aviso: um recado só, escrito num lugar só.
            return AVISO_CHAVES_DE_TESTE_SEM_MODO_DE_TESTE;
    }
}

/**
 * O estado que a loja DEVE ter: recebendo pelo app quando não falta nada e o
 * lojista não pausou. É a única definição — salvar, testar e retomar chamam
 * esta função.
 */
function estadoDesejado(
    registro: RegistroComPix | null,
    modoDeTesteDeclarado: boolean,
) {
    const faltas = faltasParaReceber(registro, modoDeTesteDeclarado);
    const pausado = registro?.pagamento_pausado === true;
    return { faltas, pausado, alvo: faltas.length === 0 && !pausado };
}

/**
 * O que escrever na ficha para ela ficar como o alvo manda — ou `null` quando
 * já está assim (escreve SÓ quando muda). Ligar leva a Public Key JUNTO, no
 * mesmo update (a ficha nunca fica meio ligada), e uma ficha já ligada com
 * outra Public Key (ou nenhuma) também conta como "mudou": é exatamente o
 * caso em que o cliente não vê PIX.
 */
function camposDaFicha(
    alvo: boolean,
    registro: RegistroComPix,
    ficha: FichaDaLoja,
): Partial<FichaDaLoja> | null {
    if (alvo) {
        const publicKey = String(registro.public_key ?? "").trim();
        if (ficha.pagamento_online && ficha.mp_public_key === publicKey) {
            return null;
        }
        return { pagamento_online: true, mp_public_key: publicKey };
    }
    return ficha.pagamento_online ? { pagamento_online: false } : null;
}

/** Por que o pagamento pelo app está (ou ficou) desligado, em uma frase. */
function motivoDoDesligamento(faltas: Falta[], pausado: boolean): string {
    if (pausado) return "ele está pausado";
    if (faltas.includes("teste")) return "o teste de conexão não passou";
    return `falta ${faltas.map((f) => ROTULO_DA_FALTA.get(f) ?? f).join(", ")}`;
}

/** Resultado de `reconciliarFicha`. */
type Reconciliacao = {
    /** A ficha DEPOIS (a mesma de antes quando nada mudou ou a escrita recusou). */
    ficha: FichaDaLoja;
    ligouAgora: boolean;
    desligouAgora: boolean;
    /** A mensagem da recusa da ficha, ou null. */
    recusa: string | null;
};

/**
 * Compara a ficha com o alvo do registro e escreve SÓ quando muda. Recusa da
 * ficha não estoura: quem chama decide o recado (o `testar` já gravou o
 * teste e não pode dar 500 por causa disso).
 */
async function reconciliarFicha(
    supabase: any,
    registro: RegistroComPix,
    modoDeTesteDeclarado: boolean,
    tempoLimiteDbMs: number = TEMPO_LIMITE_DB_MS,
): Promise<Reconciliacao> {
    const fichaAntes = await lerFichaDaLoja(supabase, tempoLimiteDbMs);
    const { alvo } = estadoDesejado(registro, modoDeTesteDeclarado);
    const campos = camposDaFicha(alvo, registro, fichaAntes);
    if (!campos) {
        return {
            ficha: fichaAntes,
            ligouAgora: false,
            desligouAgora: false,
            recusa: null,
        };
    }
    const recusa = await escreverNaFichaDaLoja(
        supabase,
        campos,
        tempoLimiteDbMs,
    );
    if (recusa) {
        return {
            ficha: fichaAntes,
            ligouAgora: false,
            desligouAgora: false,
            recusa,
        };
    }
    return {
        ficha: { ...fichaAntes, ...campos },
        ligouAgora: alvo && !fichaAntes.pagamento_online,
        desligouAgora: !alvo && fichaAntes.pagamento_online,
        recusa: null,
    };
}

/**
 * Carimbo de auditoria de QUEM ligou (`pix_ligado_em/por`), DEPOIS de a ficha
 * já ter ligado: o que vale para o cliente é a ficha, e carimbar antes
 * deixaria auditoria de um "ligou" que não ligou. Try/catch PRÓPRIO (mp-8):
 * a falha do carimbo vira `aviso`, nunca 500 com o pagamento aceso — o lojista
 * tentaria de novo achando que está desligado. Devolve o registro que ficou
 * gravado (para o chamador seguir com a versão certa).
 */
async function carimbarLigacao(
    supabase: any,
    registro: RegistroComPix,
    uidAdmin: string,
    avisos: string[],
    tempoLimiteDbMs: number = TEMPO_LIMITE_DB_MS,
): Promise<RegistroComPix> {
    const agora = new Date().toISOString();
    const carimbado: RegistroComPix = {
        ...registro,
        pix_ligado_em: agora,
        pix_ligado_por: uidAdmin,
        atualizado_em: agora,
    };
    try {
        await gravarRegistro(supabase, carimbado, tempoLimiteDbMs);
        return carimbado;
    } catch (err) {
        console.error(
            "[credenciais-mp] PIX ligado, mas o carimbo de auditoria falhou:",
            codigoSeguroDoErro(err),
        );
        avisos.push(
            "O PIX está ligado, mas não consegui registrar quem ligou; tente salvar de novo mais tarde.",
        );
        return registro;
    }
}

/**
 * Loja que DECLAROU o modo de teste (`MP_SANDBOX_PAYER_EMAIL`, ex.: a IKCOUS de
 * desenvolvimento): chave de sandbox é o esperado ali — aviso curto, como
 * sempre foi. Chave de sandbox conecta igualzinho à de produção — quem não
 * for avisado vai achar que vendeu.
 */
const AVISO_CHAVE_DE_TESTE =
    "Chave de TESTE: o PIX não vai receber dinheiro de verdade";

/**
 * Loja que NÃO declarou o modo de teste e colou chave de conta de TESTE: a
 * cliente real chega ao fim da compra e o `criar-pagamento` recusa (e-mail
 * real + chave de teste) — "Tentar de novo" para sempre. Por isso o PIX não
 * liga (falta `chave_de_teste`). O aviso diz o porquê, o conserto e o estado,
 * no idioma da lojista. É também o recado do 409 de "retomar" (um texto só).
 * A versão SEM a última frase serve quando não deu para desligar o PIX (a
 * loja ficaria sem forma de pagamento): aí "fica desligado" seria mentira.
 */
const AVISO_BASE_CHAVES_DE_TESTE =
    'Essas chaves são de TESTE. Para vender de verdade, troque pelas chaves de PRODUÇÃO (aba "Credenciais de produção" no painel do Mercado Pago).';
const AVISO_CHAVES_DE_TESTE_SEM_MODO_DE_TESTE =
    'Essas chaves são de TESTE. Para vender de verdade, troque pelas chaves de PRODUÇÃO (aba "Credenciais de produção" no painel do Mercado Pago). O PIX fica desligado até lá.';

const AVISO_MODO_DE_TESTE_EM_PRODUCAO =
    "Seu app está em modo de teste: os pagamentos com cartão vão ao Mercado Pago com um e-mail de teste no lugar do e-mail do cliente, o que pode fazer o cartão ser recusado. Peça para desligar o modo de teste (segredo MP_SANDBOX_PAYER_EMAIL) no servidor.";

/**
 * A loja DECLAROU o modo de teste? Mesma regra do `criar-pagamento`
 * (`MP_SANDBOX_PAYER_EMAIL` com `?.trim() || undefined`): ausente, vazia ou só
 * com espaços = NÃO declarou. Lê o ambiente — por isso fica FORA da função
 * pura que decide o aviso.
 */
function lojaDeclarouModoDeTeste(): boolean {
    return Boolean(Deno.env.get("MP_SANDBOX_PAYER_EMAIL")?.trim());
}

/**
 * O aviso do ambiente da conta, ou null (função PURA). Produção só avisa
 * com modo de teste declarado; null (sem sinal) nunca alarma a loja.
 * Conta de teste SEM modo declarado também BLOQUEIA o PIX (falta
 * `chave_de_teste` em `faltasParaReceber`, decisão de 14/10 que mudou a regra
 * "colou, liberou" de 30/09); com modo declarado, só avisa.
 */
function avisoDoAmbiente(
    ambiente: "producao" | "teste" | null | undefined,
    modoDeTesteDeclarado: boolean,
): string | null {
    if (ambiente === "producao" && modoDeTesteDeclarado) {
        return AVISO_MODO_DE_TESTE_EM_PRODUCAO;
    }
    if (ambiente !== "teste") return null;
    return modoDeTesteDeclarado
        ? AVISO_CHAVE_DE_TESTE
        : AVISO_CHAVES_DE_TESTE_SEM_MODO_DE_TESTE;
}

/** Junta os avisos numa frase só (cada um terminando em ponto — mp-10). */
function juntarAvisos(avisos: string[]): { aviso?: string } {
    return avisos.length ? { aviso: avisos.map(comPontoFinal).join(" ") } : {};
}

/**
 * Costura de teste (padrão da casa): client do Supabase e chamada ao MP
 * injetáveis. Em produção nada muda.
 */
export type CredenciaisDeps = {
    supabase?: any;
    /** Devolve o uid do admin de AGORA, ou null (costura de teste). */
    adminAtual?: (authorization: string | null) => Promise<string | null>;
    /** Só para a porta real de admin (`adminAtualDaSessao`): o fetch do Auth/PostgREST. */
    fetchImpl?: typeof fetch;
    buscar?: BuscarNoMp;
    /** Relógio em ms (padrão: Date.now) — o orçamento de tempo do "Testar conexão" o lê. */
    relogio?: () => number;
    /**
     * Devolve o uid do DONO da loja (`dono_da_loja`), `null` se a loja não tem
     * dono cadastrado, ou LANÇA se não deu para ler. Padrão: lê a tabela pelo
     * client de serviço.
     */
    donoAtual?: () => Promise<string | null>;
    /** Espera entre as duas tentativas do "Testar conexão" (padrão: setTimeout; teste: instantânea). */
    esperar?: (ms: number) => Promise<void>;
    /** Só o teste encurta; em produção vale `TEMPO_LIMITE_DB_MS` (4 s). */
    tempoLimiteDbMs?: number;
};

const MENSAGEM_SEM_CONFERIR_O_DONO =
    "Não consegui conferir agora quem é o dono da loja, então nada foi alterado. Tente de novo em instantes.";

/**
 * As únicas ações que um administrador NOMEADO pode fazer. Nenhuma troca a
 * conta que recebe: `ler` só mostra máscaras; `testar` usa a chave JÁ salva;
 * `desligar_pix` (pausar) é o lado seguro; `ligar_pix` (retomar) só reconcilia
 * com o que já está salvo e recusa se faltar chave.
 */
const ACOES_ABERTAS_AO_ADMIN = new Set<unknown>([
    "ler",
    "testar",
    "ligar_pix",
    "desligar_pix",
]);

export async function handler(
    req: Request,
    deps: CredenciaisDeps = {},
): Promise<Response> {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }
    if (req.method !== "POST") {
        return json(
            { erro: "Use POST com { acao: ler | salvar | testar | ligar_pix | desligar_pix }." },
            405,
        );
    }

    const tempoLimiteDbMs = deps.tempoLimiteDbMs ?? TEMPO_LIMITE_DB_MS;

    // Porta de admin ANTES de ler o corpo HTTP, banco ou MP — dinheiro.
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = readKey(
        "SUPABASE_SECRET_KEYS",
        "SUPABASE_SERVICE_ROLE_KEY",
    );
    const controleAuth = new AbortController();
    const fetchAuth: typeof fetch = (input, init) => {
        const base = deps.fetchImpl ?? globalThis.fetch;
        const sinalExterno = init?.signal;
        if (!sinalExterno) {
            return base(input, { ...init, signal: controleAuth.signal });
        }
        const propagarAborto = () => controleAuth.abort();
        if (sinalExterno.aborted) {
            controleAuth.abort();
        } else {
            sinalExterno.addEventListener("abort", propagarAborto, { once: true });
        }
        return Promise.resolve(base(input, { ...init, signal: controleAuth.signal }))
            .finally(() => sinalExterno.removeEventListener("abort", propagarAborto));
    };
    const adminAtual = deps.adminAtual ??
        ((authorization: string | null) =>
            uidDoAdmin(authorization, supabaseUrl, serviceRoleKey, fetchAuth));
    let uidAdmin: string | null;
    try {
        uidAdmin = await comTempoLimite(
            Promise.resolve().then(() => adminAtual(req.headers.get("Authorization"))),
            tempoLimiteDbMs,
            () => controleAuth.abort(),
        );
    } catch (err) {
        console.error(
            "[credenciais-mp] falha ao verificar admin:",
            codigoSeguroDoErro(err),
        );
        return json(
            { erro: "Serviço temporariamente indisponível. Tente de novo em instantes." },
            503,
        );
    }
    if (!uidAdmin) {
        return json(
            { erro: "Não autorizado: só o dono da loja mexe nas chaves de pagamento." },
            401,
        );
    }

    const leitura = await lerJsonLimitado(req, LIMITE_CORPO_BYTES);
    if (!leitura.ok) {
        if (leitura.erro === "payload_grande") {
            return json(
                { erro: "Corpo grande demais. Envie apenas as chaves necessárias." },
                413,
            );
        }
        return json({ erro: "Corpo inválido: esperado JSON." }, 400);
    }
    const raw = leitura.dados;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return json({ erro: "Corpo inválido: esperado JSON." }, 400);
    }
    const body = raw as {
        acao?: unknown;
        public_key?: unknown;
        access_token?: unknown;
        webhook_secret?: unknown;
    };

    let supabase: any;
    if (deps.supabase) {
        supabase = deps.supabase;
    } else {
        try {
            supabase = createClient(supabaseUrl, serviceRoleKey);
        } catch (err) {
            console.error(
                "[credenciais-mp] falha ao criar o client do Supabase:",
                codigoSeguroDoErro(err),
            );
            return json(
                { erro: "Serviço temporariamente indisponível. Tente de novo em instantes." },
                503,
            );
        }
    }

    const lerRegistroComPrazo = (cliente: any): Promise<RegistroComPix | null> =>
        comTempoLimite(lerRegistroMp(cliente), tempoLimiteDbMs) as Promise<
            RegistroComPix | null
        >;

    // Porta do DONO (24/11/2026): quem MUDA as chaves é só o dono da loja —
    // um administrador nomeado que trocasse o Access Token desviaria as vendas
    // para a conta dele. A lista é das ações ABERTAS, não das fechadas: ação
    // nova ou desconhecida nasce restrita. Roda antes de qualquer leitura de
    // chave, escrita na ficha ou chamada ao Mercado Pago.
    if (!ACOES_ABERTAS_AO_ADMIN.has(body.acao)) {
        const leitorDoDono = deps.donoAtual ?? (() => lerDonoDaLoja(supabase));
        const permissao = await conferirDono(
            uidAdmin,
            () => comTempoLimite(Promise.resolve().then(leitorDoDono), tempoLimiteDbMs),
            "[credenciais-mp]",
        );
        if (permissao === "so_o_dono") {
            return json(
                { erro: "Não autorizado: só o dono da loja mexe nas chaves de pagamento." },
                403,
            );
        }
        if (permissao === "indisponivel") {
            return json({ erro: MENSAGEM_SEM_CONFERIR_O_DONO }, 503);
        }
    }

    // fetchComTempo (shared/mercadopago.ts) tem assinatura (fetchFn, url,
    // init, tempoMs) — o PRIMEIRO parâmetro é o próprio fetch. Usá-lo cru aqui
    // (peça 27) fazia a URL string ocupar o lugar do fetch e todo `testar`
    // morria em TypeError dentro dele, caindo no catch de rede — o lojista
    // via "sem internet" SEMPRE, mesmo com chave boa e internet boa. A seta
    // adapta a assinatura: quem chega aqui é (url, init), como o dublê dos
    // testes e o resto da casa usam.
    const buscar = deps.buscar ??
        ((url: string, init?: RequestInit, tempoMs?: number) =>
            fetchComTempo(fetch, url, init, tempoMs));
    // Lida UMA vez por chamada, FORA das funções puras (decide qual aviso sai
    // quando a conta é de teste). Também viaja na resposta de `ler`, `salvar`
    // e `testar` como `modo_de_teste` (campo aditivo): a tela, depois de
    // reaberta, precisa saber qual das duas frases dizer.
    const modoDeTesteDeclarado = lojaDeclarouModoDeTeste();

    try {
        // ── ler: o que a tela mostra — só máscaras, último teste e o que falta.
        // SÓ leitura: nunca liga nem desliga nada (loja que já existia com o
        // estado antigo só muda quando o lojista salva, testa ou pausa).
        if (body.acao === "ler") {
            const registro = await lerRegistroComPrazo(supabase);
            const ficha = await lerFichaDaLoja(supabase, tempoLimiteDbMs);
            return json(
                {
                    ...respostaLer(registro, ficha, modoDeTesteDeclarado),
                    modo_de_teste: modoDeTesteDeclarado,
                    ...juntarAvisos(
                        registro?.ultimo_teste?.ambiente === "producao" && modoDeTesteDeclarado
                            ? [AVISO_MODO_DE_TESTE_EM_PRODUCAO]
                            : [],
                    ),
                },
                200,
            );
        }

        // ── salvar: valida, testa NA HORA se a credencial mudou, cifra e grava;
        // segredo vazio = mantém o salvo ────────────────────────────────────
        if (body.acao === "salvar") {
            if (
                (body.public_key !== undefined && body.public_key !== null &&
                    typeof body.public_key !== "string") ||
                (body.access_token !== undefined && body.access_token !== null &&
                    typeof body.access_token !== "string") ||
                (body.webhook_secret !== undefined && body.webhook_secret !== null &&
                    typeof body.webhook_secret !== "string")
            ) {
                return json(
                    { erro: "As chaves do Mercado Pago precisam ser texto." },
                    400,
                );
            }
            const publicKey = (body.public_key ?? "").trim();
            const accessToken = (body.access_token ?? "").trim();
            const webhookSecret = (body.webhook_secret ?? "").trim();

            if (!publicKey) {
                return json({ erro: "Cole a Public Key do Mercado Pago." }, 400);
            }
            if (accessToken.length > COMPRIMENTO_MAXIMO_SEGREDO) {
                return json(
                    { erro: "O Access Token é longo demais. Confira se colou apenas a chave." },
                    400,
                );
            }
            if (webhookSecret.length > COMPRIMENTO_MAXIMO_SEGREDO) {
                return json(
                    { erro: "A chave de notificações é longa demais. Confira se colou apenas a chave." },
                    400,
                );
            }
            if (publicKey === accessToken) {
                return json({ erro: ERRO_CHAVE_PUBLICA_IGUAL_AO_TOKEN_MP }, 400);
            }
            if (accessToken && !FORMATO_ACCESS_TOKEN.test(accessToken)) {
                return json(
                    { erro: "O Access Token começa com APP_USR- ou TEST-. Confira se copiou a chave inteira." },
                    400,
                );
            }
            if (webhookSecret && webhookSecret.length < 8) {
                return json(
                    { erro: "A chave de notificações parece curta demais. Confira se copiou inteira." },
                    400,
                );
            }

            const registroAntigo = await lerRegistroComPrazo(supabase);
            const chave = await chaveDeCifra();
            // Confere o segredo anterior mesmo quando veio um substituto:
            // nenhum dos dois pode ir para a ficha pública como Public Key.
            const tokenSalvo = chave && registroAntigo?.token_cifrado
                ? await decifrar(
                    registroAntigo.token_cifrado,
                    registroAntigo.token_iv,
                    chave,
                ).catch(() => null)
                : null;
            if (publicKey === tokenSalvo) {
                return json({ erro: ERRO_CHAVE_PUBLICA_IGUAL_AO_TOKEN_MP }, 400);
            }
            if (!FORMATO_CHAVE_PUBLICA_MP.test(publicKey)) {
                return json({ erro: ERRO_FORMATO_CHAVE_PUBLICA_MP }, 400);
            }
            // O único par TEST- observado até hoje é Public Key TEST- com token
            // TEST-; nunca vimos Public Key APP_USR- com token TEST-. Recusamos
            // só esse par; o par inverso não é recusado (não provado). O token
            // NOVO manda; sem ele, vale o salvo. Salvo ilegível (null) não recusa: não há
            // com o que comparar e o caminho abaixo segue como sempre foi.
            // A direção Public Key TEST- + token APP_USR- NÃO é recusada de
            // propósito: não foi provada (pendência: medir o prefixo da Public
            // Key de uma aplicação Orders).
            if (parDeAmbienteTrocado(publicKey, accessToken || tokenSalvo)) {
                return json({ erro: ERRO_PAR_DE_AMBIENTES_MP }, 400);
            }

            if (!accessToken && !registroAntigo?.token_cifrado) {
                return json(
                    { erro: "Cole também o Access Token — é a chave que processa os pagamentos." },
                    400,
                );
            }

            if (!chave) {
                return json(
                    { erro: "O cofre de chaves desta loja ainda não está configurado. Fale com o suporte." },
                    503,
                );
            }

            // O que conta como "credencial mudou": Access Token novo, Public
            // Key diferente (chave de outra conta publicada na ficha é Payment
            // Brick de uma conta cobrando pela outra — mp-8; sem registro
            // anterior, é troca) ou Chave de notificações nova. Só nesse caso
            // o teste de conexão roda aqui dentro; re-salvar sem mudar nada
            // não chama o MP nem mexe no estado.
            const trocouToken = Boolean(accessToken);
            const trocouPublicKey = registroAntigo?.public_key !== publicKey;
            const trocouChaveDeNotificacoes = Boolean(webhookSecret);
            const credencialMudou = trocouToken || trocouPublicKey ||
                trocouChaveDeNotificacoes;
            const agora = new Date().toISOString();

            // Orçamento compartilhado único do `salvar` (14 s, sempre abaixo dos
            // 20 s de MercadoPagoSection.tsx): cobre o teste do token novo +
            // conferência da fila + eventual confirmação dupla do token antigo
            // em `recusaDaTrocaDeConta`.
            const relogio = deps.relogio ?? Date.now;
            const esperar = deps.esperar ?? esperarMs;
            const inicioDoSalvar = relogio();
            const orcamentoRestanteMs = () =>
                Math.max(
                    0,
                    ORCAMENTO_DO_TESTAR_MS -
                        Math.max(0, relogio() - inicioDoSalvar),
                );

            // O TESTE VEM ANTES DE QUALQUER ESCRITA (30/09/2026): o resultado
            // decide se o pagamento pelo app fica ligado com a credencial
            // nova. Token novo em claro se veio; senão o salvo, decifrado.
            let ultimoTeste: UltimoTeste | null = registroAntigo?.ultimo_teste ??
                null;
            let testeSemResposta = false;
            if (credencialMudou) {
                const tokenDoTeste = accessToken || tokenSalvo;
                if (tokenDoTeste === null) {
                    // Token salvo ilegível: o teste falha (nunca 500) e o
                    // recado é o mesmo do `testar`.
                    ultimoTeste = {
                        quando: agora,
                        conectado: false,
                        mensagem:
                            "Não consegui ler a chave salva. Cole e salve as chaves de novo.",
                        ambiente: null,
                        conta: null,
                        conta_id: null,
                    };
                } else {
                    // T1 (02/12/2026): a mesma régua do "Testar conexão" — só
                    // 401/403 DUAS vezes seguidas (~3 s entre elas, orçamento
                    // compartilhado de 14 s) vale como chave recusada. Uma recusa
                    // isolada do Mercado Pago desligava loja boa.
                    const resultado = await testarConfirmandoARecusa(
                        tokenDoTeste,
                        buscar,
                        esperar,
                        relogio,
                        orcamentoRestanteMs(),
                    );
                    ultimoTeste = resultado.ultimoTeste;
                    testeSemResposta = resultado.semResposta;
                    // D1 (02/12/2026): o MESMO token que já vendia (mudou só a
                    // Public Key ou a Chave de notificações, que o /users/me nem
                    // testa) e o Mercado Pago NÃO respondeu: "não sei" não desliga
                    // loja boa. Nada é gravado e o teste antigo continua valendo;
                    // a lojista tenta salvar de novo. (Token NOVO que não se
                    // provou segue o caminho de sempre: não liga a chave não
                    // provada.)
                    if (
                        testeSemResposta && registroAntigo?.token_cifrado &&
                        (!accessToken || accessToken === tokenSalvo)
                    ) {
                        console.warn(
                            "[credenciais-mp] salvar: o Mercado Pago não deu resposta conclusiva e o token é o mesmo; nada foi gravado",
                        );
                        return json({ erro: MENSAGEM_SALVAR_SEM_RESPOSTA }, 503);
                    }
                }
                // Testou o MESMO token que já estava salvo (mudou só a Public
                // Key ou a Chave de notificações, ou colou o mesmo token): um
                // teste falho não apaga o id da conta que já se conhecia.
                // Token NOVO nunca herda o id do antigo.
                if (!accessToken || accessToken === tokenSalvo) {
                    ultimoTeste = comIdDaContaConhecido(
                        ultimoTeste,
                        registroAntigo?.ultimo_teste,
                    );
                }
            }

            // TROCA DE CONTA COM PAGAMENTO EM ABERTO (26/11/2026): Access
            // Token novo sobre um já salvo (primeira configuração não tem conta
            // anterior a proteger; o mesmo token colado de novo não troca
            // nada) passa pela recusa ANTES de qualquer escrita — ver
            // `recusaDaTrocaDeConta`.
            if (
                trocouToken && registroAntigo?.token_cifrado &&
                accessToken !== tokenSalvo
            ) {
                const recusaDaTroca = await recusaDaTrocaDeConta(supabase, {
                    testeDaChaveNova: ultimoTeste,
                    tokenNovo: accessToken,
                    testeDaChaveAntiga: registroAntigo.ultimo_teste,
                    tokenAntigo: tokenSalvo,
                    buscar,
                    esperar,
                    relogio,
                    orcamentoRestanteMs,
                    tempoLimiteDbMs,
                });
                if (recusaDaTroca) return recusaDaTroca;
            }

            // R1 (revisão de 30/09): o teste acima leva segundos, e o lojista
            // pode ter apertado PAUSAR nesse meio-tempo. O `registroAntigo`
            // é de ANTES do teste — gravá-lo de volta apagaria a pausa e a
            // reconciliação religaria a loja. Pausa e carimbo vêm da leitura
            // FRESCA, imediatamente antes de montar o que vai ser gravado.
            const registroFresco = await lerRegistroComPrazo(supabase);
            // T2 (02/12/2026), a mesma comparação do `testar` (A2): se as
            // CREDENCIAIS (token+iv, Public Key, chave de notificações) já não
            // são as que este salvar leu, OUTRO admin (ou outra aba) salvou
            // durante o teste. Montar o registro a partir da leitura antiga
            // apagaria o salvamento dele em silêncio e o teste feito aqui era
            // de outra chave. Nada é gravado (nem ficha, nem registro); quem
            // salvou primeiro vence e a lojista vê o estado atual e decide.
            // Vale também sem teste (re-salvar igual): a leitura antiga é a
            // base do que se grava. A pausa NÃO conta (ela vem da fresca).
            if (!mesmasCredenciais(registroAntigo, registroFresco)) {
                console.warn(
                    "[credenciais-mp] salvar: as chaves mudaram durante o teste; nada foi gravado",
                );
                return json({ erro: MENSAGEM_CHAVES_MUDARAM_SALVANDO }, 409);
            }
            const base = registroFresco ?? registroAntigo;

            const novoToken = accessToken
                ? await cifrar(accessToken, chave)
                : null;
            const novoWebhook = webhookSecret
                ? await cifrar(webhookSecret, chave)
                : null;

            // RegistroComPix (e não Registro): o carimbo do liga/desliga e a
            // PAUSA viajam junto com o que é gravado em app_settings.
            const registro: RegistroComPix = {
                public_key: publicKey,
                token_cifrado: novoToken?.cifrado ??
                    registroAntigo?.token_cifrado ?? "",
                token_iv: novoToken?.iv ?? registroAntigo?.token_iv ?? "",
                mascara_token: accessToken
                    ? mascaraDe(accessToken)
                    : registroAntigo?.mascara_token ?? "",
                webhook_cifrado: novoWebhook?.cifrado ??
                    registroAntigo?.webhook_cifrado ?? null,
                webhook_iv: novoWebhook?.iv ??
                    registroAntigo?.webhook_iv ?? null,
                mascara_webhook: webhookSecret
                    ? mascaraDe(webhookSecret)
                    : registroAntigo?.mascara_webhook ?? null,
                // Credencial que mudou: o teste dela substitui o antigo (que
                // falava da chave anterior). Nada mudou: o teste guardado
                // continua valendo.
                ultimo_teste: ultimoTeste,
                // O carimbo de quem ligou o PIX ATRAVESSA o salvar: auditoria
                // que some porque o lojista reeditou a chave não é auditoria.
                pix_ligado_em: base?.pix_ligado_em ?? null,
                pix_ligado_por: base?.pix_ligado_por ?? null,
                // A PAUSA também atravessa: ela vence salvar e testar.
                pagamento_pausado: base?.pagamento_pausado,
                pausado_em: base?.pausado_em,
                pausado_por: base?.pausado_por,
                atualizado_em: agora,
            };

            // O alvo sai do registro NOVO (com o teste novo). Só mexemos em
            // `pagamento_online` quando a credencial mudou E o alvo é outro
            // que a ficha de hoje: numa troca de credencial o ligado só
            // permanece se o teste DELA passou, e nos dois updates (ligar e
            // desligar) a Public Key vai NO MESMO update. Re-salvar igual
            // deixa o estado como está.
            const { faltas, alvo } = estadoDesejado(
                registro,
                modoDeTesteDeclarado,
            );
            const fichaAntes = await lerFichaDaLoja(supabase, tempoLimiteDbMs);
            const mudarPagamento = credencialMudou &&
                alvo !== fichaAntes.pagamento_online;
            if (mudarPagamento && alvo) {
                // Ligou agora: o carimbo entra no MESMO registro que é
                // gravado aqui (não há segunda escrita a falhar).
                registro.pix_ligado_em = agora;
                registro.pix_ligado_por = uidAdmin;
            }

            // A FICHA PRIMEIRO, o REGISTRO (app_settings) DEPOIS (mp-10): a
            // versão anterior gravava o registro (a credencial NOVA) antes de
            // publicar a Public Key, e esse update na ficha vinha DEPOIS. Se a
            // ficha recusasse, o 500 saía com a credencial nova já em vigor e
            // o PIX ainda aceso na ficha com a chave ANTIGA — toda tentativa
            // de PIX cairia numa credencial que ninguém testou, e "tente
            // salvar de novo" não desfazia nada. Nesta ordem, uma ficha que
            // recusa deixa a credencial anterior — a que está de fato vendendo
            // — intacta; só gravamos o registro depois de a ficha confirmar.
            //
            // A Public Key não é segredo: é a credencial de FRENTE, e o
            // checkout do cliente lê a da ficha da loja, não a daqui. Sem
            // publicar, a tela diz "salvo" e o cliente segue sem PIX.
            const recusa = await escreverNaFichaDaLoja(supabase, {
                mp_public_key: publicKey,
                ...(mudarPagamento ? { pagamento_online: alvo } : {}),
            }, tempoLimiteDbMs);
            if (recusa) {
                console.error(
                    "[credenciais-mp] ficha da loja recusou a Public Key:",
                    codigoSeguroDaRecusaDaFicha(recusa),
                );
                // B2 (revisão do desenho, 25/09/2026): a troca de credencial
                // que não passa no teste desliga o pagamento no MESMO update
                // (mp-8, acima) — numa loja com nenhuma forma "na entrega",
                // isso deixaria a loja SEM NENHUMA forma de pagamento, e a
                // trigger do invariante recusa. mp-8 NÃO relaxa: a saída é a
                // lojista ligar uma forma na entrega antes de trocar a chave
                // (ou não trocar ainda) — nunca o servidor decidir por ela.
                const semFormaDePagamento = recusa === LOJA_SEM_FORMA_DE_PAGAMENTO;
                // O que DESLIGOU foi o teste da chave nova que não passou:
                // a lojista precisa saber disso (e se tentar de novo pode
                // resolver) ANTES de ouvir "ligue uma forma na entrega" — ela
                // pode só ter colado a chave errada, ou a rede caiu.
                const testeFalhou = credencialMudou && !ultimoTeste?.conectado;
                const porQueDesligaria = faltas.includes("chave_de_teste")
                    // O teste passou, mas as chaves novas são de TESTE (loja sem
                    // modo de teste declarado): o PIX ficaria desligado.
                    ? "As chaves novas são de TESTE, e com elas o PIX ficaria desligado. Nada foi salvo. "
                    : !testeFalhou
                    ? ""
                    : testeSemResposta
                    ? "O teste de conexão com as chaves novas não passou porque o Mercado Pago não respondeu; tentar de novo pode resolver. Nada foi salvo. "
                    : "O teste de conexão com as chaves novas não passou: confira o Access Token. Nada foi salvo. ";
                return json(
                    {
                        erro: mensagemDeRecusaDaFicha(
                            recusa,
                            "Não consegui publicar a Public Key na ficha da loja — as chaves não foram salvas, para o pagamento pelo app não ficar com uma credencial que ninguém testou. Tente salvar de novo.",
                            `${porQueDesligaria}Ligue ao menos uma forma de pagamento na entrega antes de trocar as chaves do Mercado Pago.`,
                        ),
                    },
                    semFormaDePagamento ? 409 : 500,
                );
            }
            try {
                await gravarRegistro(supabase, registro, tempoLimiteDbMs);
            } catch (err) {
                // A ficha JÁ gravou (linha acima) e o registro que a sustenta
                // NÃO gravou: ficaria a Public Key nova (e/ou o
                // `pagamento_online` novo) na ficha com a credencial VELHA no
                // registro — o cliente veria o Brick de uma conta cobrando pela
                // outra, ou o pagamento ligado sem as chaves por trás (na 1ª
                // vez, sem registro nenhum: o criar-pagamento cairia nas
                // chaves da PLATAFORMA). O registro antigo continua de pé, então
                // a ficha é DEVOLVIDA ao que era (R2, revisão de 30/09), sem
                // repor uma falsa Public Key legada. Sem mudança na ficha,
                // o catch geral já diz a coisa certa.
                const campos: Partial<FichaDaLoja> = {};
                const chaveAnterior = fichaAntes.mp_public_key?.trim();
                // Uma chave legada não validada não pode voltar à ficha
                // pública no desfazer, nem mesmo se parecer uma Public Key.
                const chaveAnteriorInsegura = chaveAnterior !== undefined &&
                    (!FORMATO_CHAVE_PUBLICA_MP.test(chaveAnterior) ||
                        chaveAnterior === tokenSalvo || chaveAnterior === accessToken);
                if (fichaAntes.mp_public_key !== publicKey) {
                    campos.mp_public_key = chaveAnteriorInsegura ? null : fichaAntes.mp_public_key;
                }
                if (mudarPagamento) {
                    campos.pagamento_online = fichaAntes.pagamento_online;
                }
                if (Object.keys(campos).length === 0) throw err;
                console.error(
                    "[credenciais-mp] gravarRegistro falhou depois de a ficha gravar; devolvendo a ficha ao que era:",
                    codigoSeguroDoErro(err),
                );
                const desfez = await escreverNaFichaDaLoja(
                    supabase,
                    campos,
                    tempoLimiteDbMs,
                );
                if (desfez) {
                    console.error(
                        "[credenciais-mp] a reversão da ficha também falhou:",
                        codigoSeguroDaRecusaDaFicha(desfez),
                    );
                    return json(
                        {
                            erro: "Não salvei as chaves novas e não consegui devolver a ficha da loja ao que era. Confira o estado nesta tela e fale com o suporte.",
                        },
                        500,
                    );
                }
                return json(
                    {
                        erro: chaveAnteriorInsegura
                            ? "Não salvei as chaves novas. A chave pública anterior foi retirada da ficha porque não era válida. Confira os campos e salve de novo."
                            : "Não salvei as chaves novas: nada mudou — a loja segue com as chaves e o pagamento pelo app como estavam. Tente salvar de novo.",
                    },
                    500,
                );
            }

            const ficha = await lerFichaDaLoja(supabase, tempoLimiteDbMs);
            // Só ACRESCENTA campos (a tela de Ajustes já consome o resto):
            // desligar calado seria o lojista descobrindo pelo cliente.
            const avisos: string[] = [];
            if (credencialMudou) {
                if (!ultimoTeste?.conectado) {
                    const dica = testeSemResposta
                        ? "Toque em Testar conexão para tentar de novo."
                        : "Confira o Access Token e salve de novo.";
                    avisos.push(
                        mudarPagamento && !alvo
                            ? `Desliguei o pagamento pelo app: o teste de conexão com as chaves novas não passou. ${dica}`
                            : `Salvei as chaves, mas o pagamento pelo app não ligou: o teste de conexão não passou. ${dica}`,
                    );
                } else if (
                    mudarPagamento && !alvo && !faltas.includes("chave_de_teste")
                ) {
                    // (Chave de TESTE desligou? O aviso logo abaixo já diz —
                    // e diz o porquê —; repetir aqui seria dois avisos.)
                    avisos.push(
                        `Desliguei o pagamento pelo app: ${motivoDoDesligamento(faltas, false)}.`,
                    );
                }
            }
            // Produção com e-mail de teste avisa mesmo no re-salvar ou em
            // pausa. Para conta de teste, mantém a regra anterior do aviso.
            const avisoDeAmbiente = avisoDoAmbiente(
                ultimoTeste?.ambiente,
                modoDeTesteDeclarado,
            );
            if (
                avisoDeAmbiente &&
                (ultimoTeste?.ambiente === "producao" ||
                    (credencialMudou && (!modoDeTesteDeclarado || alvo)))
            ) {
                avisos.push(avisoDeAmbiente);
            }
            return json(
                {
                    ...respostaLer(registro, ficha, modoDeTesteDeclarado),
                    modo_de_teste: modoDeTesteDeclarado,
                    // A tela só fala do teste quando ele RODOU (re-salvar sem
                    // mudar nada não chama o Mercado Pago).
                    testou: credencialMudou,
                    ...(mudarPagamento && !alvo ? { pix_desligado: true } : {}),
                    ...juntarAvisos(avisos),
                },
                200,
            );
        }

        // ── testar: fala com o MP DAQUI, com a chave decifrada no servidor ──
        // e RECONCILIA a ficha com o resultado: liga se tudo passou e o
        // lojista não pausou; desliga se o teste falhou.
        if (body.acao === "testar") {
            const registro = await lerRegistroComPrazo(supabase);
            if (!registro?.token_cifrado) {
                return json(
                    { erro: "Salve o Access Token antes de testar a conexão." },
                    409,
                );
            }
            const chave = await chaveDeCifra();
            if (!chave) {
                return json(
                    { erro: "O cofre de chaves desta loja ainda não está configurado. Fale com o suporte." },
                    503,
                );
            }
            let token: string;
            try {
                token = await decifrar(
                    registro.token_cifrado,
                    registro.token_iv,
                    chave,
                );
            } catch {
                return json(
                    { erro: "Não consegui ler a chave salva. Cole e salve as chaves de novo." },
                    500,
                );
            }

            const teste = await testarConfirmandoARecusa(
                token,
                buscar,
                deps.esperar ?? esperarMs,
                deps.relogio ?? Date.now,
            );
            if (teste.semResposta) {
                // "Não sei" NÃO é "chave recusada": nada é gravado (nem o
                // último teste) e a ficha nem é lida — o pagamento fica como
                // estava (02/12/2026). O recado vai como `erro`, que é o
                // formato que a tela já mostra sem mexer no estado. A causa
                // técnica já saiu no log de `executarTesteDeConexao` (sem token).
                console.warn(
                    "[credenciais-mp] testar: o Mercado Pago não deu resposta conclusiva; o estado do pagamento ficou como estava",
                );
                return json({ erro: MENSAGEM_TESTE_SEM_RESPOSTA }, 503);
            }
            // R1 (revisão de 30/09) + A2 (02/12/2026): o teste leva segundos e
            // o registro pode mudar nesse meio-tempo. A pausa mudou: vale a
            // leitura FRESCA (gravar o `registro` lido antes apagaria a pausa e
            // a reconciliação religaria a loja). As CHAVES mudaram (outro admin
            // ou outra aba salvou): o resultado é da chave ANTIGA, então não é
            // gravado — gravar por cima apagaria a chave nova (loja sem
            // pagamento) e ainda daria "teste verde" a uma chave não provada.
            const registroFresco = await lerRegistroComPrazo(supabase);
            if (!registroFresco || !mesmasCredenciais(registro, registroFresco)) {
                console.warn(
                    "[credenciais-mp] testar: as chaves mudaram durante o teste; o resultado não foi gravado",
                );
                return json({ erro: MENSAGEM_CHAVES_MUDARAM_NO_TESTE }, 409);
            }
            // O MESMO token salvo: um teste falho não apaga o id da conta já
            // conhecido (sem ele, a próxima troca não provaria "mesma conta").
            const ultimoTeste = comIdDaContaConhecido(
                teste.ultimoTeste,
                registroFresco.ultimo_teste,
            );
            // Parte SÓ da leitura fresca (as credenciais são idênticas às da
            // antiga): muda apenas o resultado do teste e o carimbo de quando.
            let registroAtual: RegistroComPix = {
                ...registroFresco,
                ultimo_teste: ultimoTeste,
                atualizado_em: ultimoTeste.quando,
            };
            await gravarRegistro(supabase, registroAtual, tempoLimiteDbMs);

            const avisos: string[] = [];
            const avisoDeAmbiente = avisoDoAmbiente(
                ultimoTeste.ambiente,
                modoDeTesteDeclarado,
            );
            const { faltas, pausado } = estadoDesejado(
                registroAtual,
                modoDeTesteDeclarado,
            );
            // Conta de TESTE sem modo de teste declarado = falta
            // `chave_de_teste`: o PIX fica (ou continua) desligado e o aviso
            // sai SEMPRE que se testa — mesmo com o PIX já desligado. No modo
            // declarado (sandbox legítimo) segue como era: só quando liga.
            const chaveDeTeste = faltas.includes("chave_de_teste");
            const reconciliacao = await reconciliarFicha(
                supabase,
                registroAtual,
                modoDeTesteDeclarado,
                tempoLimiteDbMs,
            );
            if (
                avisoDeAmbiente &&
                (ultimoTeste.ambiente === "producao" ||
                    (chaveDeTeste && !reconciliacao.recusa))
            ) {
                avisos.push(avisoDeAmbiente);
            }
            if (reconciliacao.recusa) {
                // O teste JÁ está gravado; a recusa da ficha não vira 500 (o
                // lojista perderia o resultado do teste). A ficha fica como
                // estava e o recado diz o que fazer.
                console.error(
                    "[credenciais-mp] ficha da loja recusou a reconciliação depois do teste:",
                    codigoSeguroDaRecusaDaFicha(reconciliacao.recusa),
                );
                if (chaveDeTeste) {
                    // Não deu para desligar: o aviso NÃO pode dizer que o PIX
                    // "fica desligado" — só o porquê e o conserto, e o que
                    // impediu o desligamento.
                    avisos.push(AVISO_BASE_CHAVES_DE_TESTE);
                    avisos.push(
                        reconciliacao.recusa === LOJA_SEM_FORMA_DE_PAGAMENTO
                            ? "Mas não consegui desligar o pagamento pelo app: a loja ficaria sem nenhuma forma de pagamento. Ligue ao menos uma forma de pagamento na entrega e teste de novo"
                            : mensagemDeRecusaDaFicha(
                                reconciliacao.recusa,
                                "Mas não consegui desligar o pagamento pelo app na ficha da loja agora. Toque em Testar conexão para tentar de novo",
                            ),
                    );
                } else {
                    avisos.push(
                        reconciliacao.recusa === LOJA_SEM_FORMA_DE_PAGAMENTO
                            ? "O teste de conexão não passou, mas não consegui desligar o pagamento pelo app: a loja ficaria sem nenhuma forma de pagamento. Ligue ao menos uma forma de pagamento na entrega e teste de novo"
                            : mensagemDeRecusaDaFicha(
                                reconciliacao.recusa,
                                "O teste foi feito, mas não consegui atualizar o pagamento pelo app na ficha da loja agora. Toque em Testar conexão para tentar de novo",
                            ),
                    );
                }
            } else if (reconciliacao.ligouAgora) {
                if (avisoDeAmbiente && modoDeTesteDeclarado && ultimoTeste.ambiente === "teste") {
                    avisos.push(avisoDeAmbiente);
                }
                registroAtual = await carimbarLigacao(
                    supabase,
                    registroAtual,
                    uidAdmin,
                    avisos,
                    tempoLimiteDbMs,
                );
            } else if (reconciliacao.desligouAgora && !chaveDeTeste) {
                // (Chave de TESTE desligou? O aviso lá em cima já diz.)
                avisos.push(
                    `Desliguei o pagamento pelo app: ${motivoDoDesligamento(faltas, pausado)}.`,
                );
            }
            return json(
                {
                    conectado: ultimoTeste.conectado,
                    mensagem: ultimoTeste.mensagem,
                    ambiente: ultimoTeste.ambiente,
                    conta: ultimoTeste.conta,
                    quando: ultimoTeste.quando,
                    pix_ligado: reconciliacao.ficha.pagamento_online,
                    public_key_na_loja: publicKeyNaLoja(
                        registroAtual,
                        reconciliacao.ficha,
                    ),
                    faltando: faltas,
                    pausado,
                    modo_de_teste: modoDeTesteDeclarado,
                    ...juntarAvisos(avisos),
                },
                200,
            );
        }

        // ── ligar_pix = RETOMAR: tira a pausa e reconcilia ─────────────────
        // (nome da ação mantido por compatibilidade com quem já a chama). Só
        // retoma com a loja INTEIRA: faltando qualquer chave ou o teste, 409
        // com o recado do que falta e NADA gravado — vitrine com PIX que o
        // Mercado Pago recusa é cliente travado no fim da compra.
        if (body.acao === "ligar_pix") {
            const registro = await lerRegistroComPrazo(supabase);
            const faltas = faltasParaReceber(registro, modoDeTesteDeclarado);
            if (!registro || faltas.length > 0) {
                return json({ erro: recadoDaFalta(faltas[0] ?? "teste") }, 409);
            }

            // REGISTRO (a pausa sai) ANTES da ficha: uma falha no meio só
            // pode deixar "completo e não pausado, com a ficha desligada" — o
            // lado seguro, que o próximo teste ou retomar conserta. Na ordem
            // inversa a ficha ficaria LIGADA com a pausa ainda de pé no
            // registro (a tela diria "Pausado" com a loja vendendo).
            let registroAtual: RegistroComPix = registro;
            if (
                registro.pagamento_pausado === true || registro.pausado_em ||
                registro.pausado_por
            ) {
                registroAtual = {
                    ...registro,
                    pagamento_pausado: false,
                    pausado_em: null,
                    pausado_por: null,
                    atualizado_em: new Date().toISOString(),
                };
                await gravarRegistro(supabase, registroAtual, tempoLimiteDbMs);
            }

            // Ligar leva a Public Key no MESMO update: a ficha nunca fica
            // meio ligada (aceso sem chave é justamente o beco sem saída do
            // checkout).
            const reconciliacao = await reconciliarFicha(
                supabase,
                registroAtual,
                modoDeTesteDeclarado,
                tempoLimiteDbMs,
            );
            if (reconciliacao.recusa) {
                console.error(
                    "[credenciais-mp] ficha da loja recusou ligar o PIX:",
                    codigoSeguroDaRecusaDaFicha(reconciliacao.recusa),
                );
                return json(
                    {
                        erro: mensagemDeRecusaDaFicha(
                            reconciliacao.recusa,
                            "Não consegui ligar o PIX na ficha da loja agora. Tente de novo em instantes.",
                        ),
                    },
                    500,
                );
            }

            const avisos: string[] = [];
            const avisoDeAmbiente = avisoDoAmbiente(
                registroAtual.ultimo_teste?.ambiente,
                modoDeTesteDeclarado,
            );
            if (avisoDeAmbiente) avisos.push(avisoDeAmbiente);
            const agora = new Date().toISOString();
            if (reconciliacao.ligouAgora) {
                await carimbarLigacao(
                    supabase,
                    registroAtual,
                    uidAdmin,
                    avisos,
                    tempoLimiteDbMs,
                );
            }
            return json(
                {
                    pix_ligado: reconciliacao.ficha.pagamento_online,
                    public_key_na_loja: publicKeyNaLoja(
                        registroAtual,
                        reconciliacao.ficha,
                    ),
                    quando: agora,
                    pausado: false,
                    faltando: [],
                    // `comPontoFinal` (mp-10): sem ele, dois avisos juntos
                    // grudavam sem pontuação.
                    ...juntarAvisos(avisos),
                },
                200,
            );
        }

        // ── desligar_pix = PAUSAR: sempre permitido ────────────────────────
        // Desligar é o lado seguro (o cliente volta a ver só os meios de
        // pagamento manuais), então não depende de teste nem de chave salva.
        // A FICHA PRIMEIRO; só se ela aceitar a pausa é gravada no registro
        // (senão a tela diria "Pausado" com o pagamento vendendo, e a recusa
        // do invariante deixaria uma pausa que nunca aconteceu).
        if (body.acao === "desligar_pix") {
            const recusa = await escreverNaFichaDaLoja(supabase, {
                pagamento_online: false,
            }, tempoLimiteDbMs);
            if (recusa) {
                console.error(
                    "[credenciais-mp] ficha da loja recusou desligar o PIX:",
                    codigoSeguroDaRecusaDaFicha(recusa),
                );
                // Formas de pagamento por loja (25/09/2026): desligar o PIX
                // numa loja SEM nenhuma forma "na entrega" deixaria a loja
                // sem forma de pagamento nenhuma — a trigger do invariante
                // (migration 20261174000000) recusa, e o recado aqui é
                // amigável em vez do 500 genérico.
                const semFormaDePagamento = recusa === LOJA_SEM_FORMA_DE_PAGAMENTO;
                return json(
                    {
                        erro: mensagemDeRecusaDaFicha(
                            recusa,
                            "Não consegui desligar o PIX na ficha da loja agora. Tente de novo em instantes.",
                            "Ligue ao menos uma forma de pagamento na entrega antes de desligar o PIX pelo app.",
                        ),
                    },
                    semFormaDePagamento ? 409 : 500,
                );
            }
            // Sem registro (loja que vende pelas chaves da plataforma) não há
            // onde gravar a pausa — e nem o que o automático religasse.
            let registroPausado: RegistroComPix | null = null;
            try {
                const registro = await lerRegistroComPrazo(supabase);
                if (registro) {
                    const agora = new Date().toISOString();
                    registroPausado = {
                        ...registro,
                        pagamento_pausado: true,
                        pausado_em: agora,
                        pausado_por: uidAdmin,
                        atualizado_em: agora,
                    };
                    await gravarRegistro(supabase, registroPausado, tempoLimiteDbMs);
                }
            } catch (err) {
                console.error(
                    "[credenciais-mp] pagamento desligado, mas a pausa não ficou registrada:",
                    codigoSeguroDoErro(err),
                );
                return json(
                    {
                        erro: "Desliguei o pagamento pelo app, mas não consegui registrar a pausa: ele pode voltar a ligar sozinho no próximo teste. Toque em Pausar de novo.",
                    },
                    500,
                );
            }
            return json(
                {
                    pix_ligado: false,
                    pausado: registroPausado !== null,
                    faltando: faltasParaReceber(
                        registroPausado,
                        modoDeTesteDeclarado,
                    ),
                },
                200,
            );
        }

        return json(
            {
                erro:
                    "Ação desconhecida: use ler, salvar, testar, ligar_pix ou desligar_pix.",
            },
            400,
        );
    } catch (err) {
        // Nada do corpo da requisição entra aqui — só o código seguro da falha.
        console.error(
            "[credenciais-mp] Falha interna:",
            codigoSeguroDoErro(err),
        );
        const mensagem = String(
            err instanceof Error ? err.message : "",
        ).startsWith("storage_")
            ? "Não consegui gravar as chaves agora. Tente de novo em instantes."
            : "Algo saiu do previsto aqui dentro. Tente de novo em instantes.";
        return json({ erro: mensagem }, 500);
    }
}

// `(req) => handler(req)`, e não `serve(handler)` direto: o `serve` do std
// passa um segundo argumento (ConnInfo) que cairia em `deps`. Em teste não
// sobe servidor (mesmo padrão do estornar-pagamento).
const isTesting = Deno.mainModule.endsWith("_test.ts") ||
    Deno.mainModule.endsWith("_test.js") ||
    Deno.mainModule.includes("index_test");
if (!isTesting) serve((req: Request) => handler(req));
