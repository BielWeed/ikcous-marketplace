#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename -- o estado mora em <pasta>/<slug>.<ext>: a pasta passa por exigirPastaSegura (absoluta, fora do repositório e de qualquer árvore git) e o slug casa RE_PROJETO antes de qualquer acesso ao disco. */
/* eslint-disable security/detect-object-injection -- as chaves indexadas são nomes de passo de PASSOS (lista fechada) ou o slug já conferido por RE_PROJETO, sempre com Object.hasOwn. */
/**
 * nova-loja.mjs — o comando ASSISTIDO que abre uma loja nova passo a passo
 * (plano nova-loja de 26/11/2026, tarefas C1, C2 e C3; o desenho vem do L4b).
 * Nesta versão: abrir, receber, endereco-livre, criar-projeto, banco, ficha,
 * dominio, segredos, functions, login, criar-dona, primeira-admin, definir-dono,
 * trocar-dono (uma
 * fase só, pelo acesso da org central, com a dupla confirmação; A15),
 * ligar-email e conferir. cadastro, marca e chave-do-plano têm o nome
 * guardado e recusam (NÃO, sem rede, AGUARDANDO): o cadastro ainda não está
 * ligado (sai pelo cadastro-da-loja.mjs); a marca e a chave-do-plano dependem
 * de a release alcançar loja só-OAuth (CACA-PORTAO-LE-LOJA-NOVA).
 *
 *   node scripts/frota/nova-loja.mjs <passo> --loja <slug> [--aplicar] [opções]
 *
 *   abrir          --client-id <id> --redirect <url>   (client_secret pela ENTRADA)
 *   receber        (o código colado pela ENTRADA, nunca por argumento)
 *   endereco-livre (só OLHA se <slug>.vercel.app está livre; antes do criar-projeto)
 *   criar-projeto  [--org <slug>]   (padrão: a org central, scripts/frota/org-central.json)
 *   banco          (só com HEAD == topo da release; migrations do commit)
 *   ficha         [--nome <apelido>]
 *   dominio        (grava <slug>.vercel.app em store_config.dominio_publico)
 *   segredos       (segredos-da-loja.mjs, B1)
 *   cadastro       (ainda não ligado: sai pelo cadastro-da-loja.mjs)
 *   functions      (functions-da-loja.mjs, B2: só com HEAD == topo da release)
 *   login          (login-da-loja-nova.mjs, B4: domínio <slug>.vercel.app)
 *   endereco       [--caderneta <estado>:<ref>]  (reserva <slug>.vercel.app no projeto da
 *                   Vercel, SÓ com a loja já adormecida na caderneta; depois do login)
 *   marca          (pendente)
 *   chave-do-plano (pendente)
 *   criar-dona     (a conta da dona, já confirmada, com SENHA PROVISÓRIA que aparece
 *                   uma vez só, na tela; o e-mail pela ENTRADA, duas vezes)
 *   primeira-admin (o e-mail da administradora pela ENTRADA, nunca por argumento)
 *   definir-dono   (a administradora única vira a dona; só loja do nova-loja)
 *   trocar-dono    (o e-mail da nova dona, o nome da loja e as 2 primeiras
 *                   letras do e-mail da dona de HOJE, tudo pela ENTRADA)
 *   ligar-email    (login-da-loja-nova.mjs: liga o gancho de e-mail do login,
 *                   depois que a lojista cadastrou o Gmail no painel)
 *   conferir       (só leitura: a lista do que torna a loja pronta para
 *                   vender; "pronta" só com TODOS os itens SIM — o e-mail de
 *                   confirmação e o Mercado Pago inclusive; o que é da
 *                   lojista aparece como ATENÇÃO e não vira "pronta")
 *
 * O QUE ESTE ARQUIVO GARANTE (tests/frota_nova_loja_comando_test.ts trava):
 *  - SEM --aplicar NADA sai nem se grava: nenhum fetch (nem o POST do
 *    /oauth/token, que gira o refresh; nem o POST do database/query, que é
 *    POST até para SELECT), nenhuma gravação de cofre, nenhum arquivo de
 *    estado. O ensaio é só leitura do estado LOCAL e diz o que faria;
 *  - cada passo é idempotente e retoma pelo arquivo de ESTADO local:
 *    %LOCALAPPDATA%\ikcous\frota\nova-loja\<slug>.json (fora do repositório,
 *    a mesma regra de pasta do cofre-local). O estado só aceita os campos de
 *    CAMPOS_DO_ESTADO (lista branca conferida ANTES do disco): nunca token,
 *    refresh, código, client_secret, db_pass, e-mail nem chave da loja;
 *  - uma rodada com --aplicar segura a trava <slug>.trava da pasta do estado:
 *    dois comandos da MESMA loja nunca correm juntos (dois criar-projeto
 *    fariam dois POST); o segundo é NÃO sem nenhum fetch. Se a marca da trava
 *    não chega a ser escrita, a própria travar apaga o arquivo que criou (só
 *    se ainda for o dela), como o cofre-local;
 *  - a loja (slug) que não cabe no cadastro (nome de segredo
 *    SUPABASE_ACCESS_TOKEN_<LOJA> com sufixo de até 24, domínio <slug>.vercel.app
 *    sem hífen no fim) é recusada já no abrir, antes de qualquer autorização;
 *  - estado local que não grava DEPOIS do POST do projeto é INCERTO (o projeto
 *    pode ter nascido; a retomada o acha pelo nome), nunca NÃO;
 *  - o access token só existe em memória: cada rodada renova UMA vez pelo
 *    acesso-oauth.mjs, que grava o refresh novo no cofre ANTES de devolver o
 *    access token (e recusa renovação simultânea, mesmo de outro processo);
 *  - criar-projeto PARA se a autorização não cobre EXATAMENTE a organização
 *    informada (a lista de orgs do token tem de ser só ela); procura o projeto
 *    pelo nome ANTES de criar (a resposta de um POST anterior pode ter se
 *    perdido); a senha do banco é gerada forte, gravada SÓ no cofre DPAPI
 *    (%LOCALAPPDATA%\ikcous\frota\banco) ANTES do POST e reaproveitada se o
 *    POST precisar ser repetido; espera ACTIVE_HEALTHY de 10 em 10 s por até
 *    5 min (o mesmo padrão do provider Terraform da Supabase);
 *  - banco chama o instalador-banco.mjs (uma migration por chamada) e só diz
 *    SIM se, relido o banco depois, a fila INTEIRA está no ledger e a marca da
 *    instalação está concluída; envios sem erro com a releitura de conferência
 *    caída = INCERTO (não dá para dizer que não ficou). Loja que ESTE comando
 *    instalou e que uma release deixou para trás (ainda fora do cadastro da
 *    frota) recebe só as migrations novas do fim (atualizarConcluida do
 *    instalador, lote 566); a do cadastro, pelo aplicar-migrations.yml. Uma
 *    RECUSA sem dano (nada gravado, a instalação de pé: checkout velho, loja
 *    do cadastro atrasada, banco que mudou no meio) nunca rebaixa o SIM
 *    gravado — a rodada diz NÃO e o estado fica SIM. Do zero ou atualizando,
 *    o banco só instala as migrations do commit APROVADO (HEAD == topo do
 *    ramo da release, o commitAprovado do functions), lidas DO COMMIT e nunca
 *    da pasta (lote 573): checkout de outra branch, topo ilegível ou git que
 *    não lê = NÃO antes de qualquer pedido ao Supabase, sem gravar nada;
 *  - criar-dona (decisão do sócio, 01/12/2026; scripts/frota/criar-dona.mjs):
 *    o e-mail de confirmação não chega à dona, então o dono cria a conta dela
 *    JÁ CONFIRMADA pelo Auth da loja (email_confirm = true) com senha
 *    provisória forte, que aparece UMA vez só na tela interativa (telaDoDono,
 *    o stderr de um terminal) e nunca na saída, no estado, em erro ou em
 *    log; a chave de serviço sai do reveal=true da gestão e só vive na
 *    memória. Conta que já existe = NÃO sem alterar nada (nem senha, nem
 *    confirmação). Mesmas recusas de loja do definir-dono (IKCOUS, Savy,
 *    legados). O estado guarda só o veredito, e só quando houve escrita;
 *  - primeira-admin chama o primeira-admin.mjs (B3) com o acesso OAuth desta
 *    rodada: o e-mail entra pela entrada e só vai ao banco (nunca ao estado, à
 *    saída nem à mensagem); a transação do B3 tem o SET LOCAL ROLE postgres
 *    (as travas de cargo leem o GUC role) e repete todas as guardas;
 *  - segredos, functions e login chamam os scripts B com o cliente da gestão
 *    DESTA rodada (o token OAuth renovado do cofre, nunca o
 *    SUPABASE_ACCESS_TOKEN do ambiente) e repassam o veredito deles sem que
 *    INCERTO vire SIM; o B2 só publica com o HEAD no topo do ramo da release
 *    e a recusa dele é repassada como veio; ele compara o CÓDIGO no ar com o
 *    do commit (o critério e o download do portão da release; lote 566) e
 *    republica o que difere. O download real (CLI do Supabase) só entra pela
 *    linha de comando (principal); sem ele, nada no ar é dado como igual.
 *    O download leva o token OAuth da ORG desta rodada (lote 573): o CLI
 *    tenta com ele e, se não servir, com o login de quem roda (o portão da
 *    release só usa o login, como antes); se os dois falham, a saída diz a
 *    causa provável e o que fazer (semDownload). Mensagem de script B que manda
 *    "rodar sem --aplicar" para ler o estado é reescrita para o conferir
 *    (pelo nova-loja, sem --aplicar não se lê nada);
 *  - definir-dono (regra do sócio, 26/11): sem dono e com EXATAMENTE uma
 *    administradora (nas duas fontes do cargo, e-mail confirmado), grava essa
 *    pessoa como dona numa transação (READ COMMITTED, advisory lock, LOCK
 *    TABLE, SET LOCAL ROLE postgres, as guardas de novo, conferência pela
 *    88c) e relê; dona igual = SIM sem gravar; dono diferente, dono que não é
 *    mais admin, 0 ou 2+ admins = NÃO (não troca nem escolhe); leitura que
 *    falha = INCERTO. Nenhum e-mail: a dona é o id que o banco acha. Só em
 *    loja com estado local (criar-projeto e banco SIM) e NUNCA na IKCOUS nem
 *    na Savy (pelo nome e pelo ref: lojas.json e os refs fixos);
 *  - trocar-dono (T1 de 26/11 e A15 do plano da org central): sqlDaTroca
 *    lê, decidirTroca decide (e-mail da dona de hoje = SIM sem gravar;
 *    recusas IKT01..IKT06 = NÃO, IKT06 = conta nova banida ou apagada no
 *    Auth; fora do formato = INCERTO) e sqlTrocarDono troca numa transação
 *    com as travas do definir-dono. Uma fase só, pelo acesso da ORG central
 *    (a lojista não tem conta técnica; não há link nem código da dona): com
 *    a troca possível, a DUPLA CONFIRMAÇÃO no terminal — o nome da loja,
 *    igual ao --loja, e as 2 primeiras letras do e-mail da dona de HOJE,
 *    conferidas no banco por sqlDaConfirmacao (só leitura; o e-mail não sai
 *    de lá). Confirmação errada = NÃO sem escrever; conferência que cai =
 *    INCERTO sem escrever. Só então a transação e a releitura (divergente =
 *    INCERTO). O estado só ganha o veredito, e só depois que a escrita saiu.
 *    O pedido escrito da assinante, o canal já cadastrado e as 48 h da outra
 *    admin (decisão do sócio, D1) são procedimento: runbook ligar-loja-nova,
 *    "Trocar a dona". As recusas de loja são as do definir-dono (IKCOUS,
 *    Savy, alvos legados, loja fora do nova-loja). O e-mail inteiro nunca vai
 *    ao estado, ao cofre, à saída nem à mensagem (sai 2 letras, ••• e o
 *    domínio);
 *  - ficha confere store_config id = 1 (semeada pela migration
 *    20261540000000) e GERA, sem executar, o SQL da linha em frota_lojas e a
 *    entrada de lojas.json para o passo de cadastro (B5);
 *  - dominio (26/11/2026) é o ÚNICO que grava store_config.dominio_publico
 *    numa loja nova (sem ele o porteiro responde 503 e o identidade-bootstrap
 *    --alvo-novo recusa): lê a ficha, e só com o domínio VAZIO manda UM
 *    UPDATE guardado (`AND dominio_publico IS NULL`: nunca sobrescreve) e
 *    relê. Igual ao esperado = SIM (sem escrever, se já estava); outro valor
 *    = NÃO (diz qual, não toca); a trava dominio_publico_so_muda_pela_frota
 *    (42501) = NÃO; resposta perdida ou releitura caída = INCERTO;
 *  - ORDEM (decisão de 02/12/2026, a loja nasce EM PREPARO): endereco-livre ->
 *    criar-projeto -> banco -> ficha -> dominio -> segredos -> login -> (caderneta:
 *    cadastro-da-loja.mjs, a loja nasce adormecida) -> endereco -> PR do cadastro ->
 *    functions -> estado-da-loja --acordar. O portão nunca vê a loja antes de ela
 *    estar adormecida na caderneta;
 *  - endereco-livre só OLHA (lojas.json, politica, canais e UMA leitura GET do
 *    nosso projeto na Vercel): nada é reservado (nome devolvido volta para a
 *    fila pública). Nome de OUTRA conta só aparece ao reservar (endereco);
 *  - endereco só reserva com criar-projeto SIM e a loja ADORMECIDA na caderneta
 *    com o MESMO ref (d.lerCaderneta; na linha de comando real, o atestado
 *    --caderneta <estado>:<ref>, porque a caderneta só o MCP da sessão lê); depois
 *    de reservar e reler, confere pelo endereço real (d.sondar) que o porteiro
 *    responde 503 adormecida COM o ref desta loja, e DESFAZ a reserva (DELETE,
 *    provado por releitura) se vier qualquer outra resposta, SÓ a que ESTA rodada
 *    abriu (POST desta execução aceito); endereço que já existia (retomada) nunca
 *    é desfeito: porteiro com loja ativa = NÃO, sem amostra ou discordando = INCERTO; sem a prova de que
 *    saiu = INCERTO mandando tirar à mão. Sem o SIM do porteiro nunca há SIM;
 *  - conferir mostra o estado real da loja nova (itens portão e depois-de-acordar,
 *    só leitura): em preparo / no portão; "pronta para vender" exige o
 *    --depois-de-acordar SIM (d.lerDepoisDeAcordar; a linha de comando real não
 *    tem registro dele, então fica INCERTO) E todos os outros itens, as functions
 *    inclusive;
 *  - endereco (A11) reserva <slug>.vercel.app no
 *    projeto Vercel de politica.projetoVercel pela CLI `vercel api` (runner
 *    injetado; o real só pela linha de comando): lê, reserva e relê. Sem
 *    --aplicar, nenhum spawn. Já no projeto com a reserva PRÓPRIA aceita no
 *    estado (reservadoEm: o POST desta máquina voltou com código 0 e o
 *    domínio legível) = SIM sem reservar; só com o pedido (postEm) = INCERTO
 *    (outra máquina pode ter reservado o mesmo nome junto); sem pedido =
 *    INCERTO (C3: pode ser de loja apagada, nunca se reaproveita); de outro
 *    projeto ou outra
 *    conta = NÃO ("escolha outro nome"); saída ilegível = INCERTO. Slug no
 *    lojas.json (ativa ou `aposentada`) ou host já declarado como de outra
 *    loja (politica.json, canais) = NÃO sem spawn, salvo a retomada da MESMA
 *    loja. Projeto, time, escopo e host passam por formato fechado antes de
 *    virar argumento;
 *  - ligar-email (08/12/2026) liga o Send Email Hook pela autorização da ORG,
 *    porque o token dos workflows não tem (nem vai ter) escrita em Auth config
 *    e Project settings. Chama o ativarGanchoNovo: as MESMAS conferências de
 *    antes do ativar-email-do-login.cjs (login-da-loja-regras.cjs), PATCH só
 *    do gancho e do limite de e-mails (que só sobe), releitura de tudo; SIM só
 *    com o gancho ligado, o endereço desta loja intocado e o resto do Auth
 *    igual. NUNCA na IKCOUS, na Savy nem em alvo legado;
 *  - veredito de todo passo: SIM, NÃO ou INCERTO. INCERTO nunca vira SIM, e
 *    nenhuma mensagem leva token, código, segredo ou corpo cru de resposta.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { criarAcessoOAuth } from "./acesso-oauth.mjs";
import {
  ErroDoCofre,
  criarCofreDpapi,
  exigirPastaSegura,
  pastaPadraoDoCofre,
  pastaPadraoDoCofreDoBanco,
} from "./cofre-local.mjs";
import {
  lojaForaDoAr,
  resolverCliVercel,
  sondarEndereco,
} from "./conferir-frota.mjs";
import { criarDona } from "./criar-dona.mjs";
import {
  Recusa as RecusaDoCommit,
  commitAprovado,
  executar as executarFunctions,
  gitReal,
} from "./functions-da-loja.mjs";
import {
  SQL_PRIVILEGIOS_DO_POSTGRES,
  arquivosDoCommit,
  arquivosDoRepo,
  clienteComRitmo,
  instalar,
  lerEstado,
  lerPrivilegiosPadrao,
  planejarInstalacao,
} from "./instalador-banco.mjs";
import {
  ativarGanchoNovo,
  configurarLoginNovo,
  lerEmailDaLojaNova,
} from "./login-da-loja-nova.mjs";
import {
  executar as executarPrimeiraAdmin,
  literalDoEmail,
} from "./primeira-admin.mjs";
import { baixadorDeFuncaoPeloCli } from "./publicar-release.mjs";
import { redefinirDona } from "./redefinir-dona.mjs";
import {
  SQL_SAUDE,
  faltandoNo,
  instalarSegredos,
  lerEstado as lerEstadoDosSegredos,
} from "./segredos-da-loja.mjs";
import {
  API_GESTAO,
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  criarClienteGestao,
  sanitizarRetryAfter,
} from "./supabase-gestao.mjs";

const require = createRequire(import.meta.url);
const {
  CAMINHO_LOJAS,
  RE_PROJETO,
  RE_REF,
  RE_SEGREDO,
  textoSeguro,
  validarCadastro,
} = require("./lojas.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");

export const PASSOS = Object.freeze([
  "autorizar",
  "abrir",
  "receber",
  "endereco-livre",
  "criar-projeto",
  "banco",
  "ficha",
  "dominio",
  "segredos",
  "login",
  "endereco",
  "cadastro",
  "functions",
  "marca",
  "chave-do-plano",
  "criar-dona",
  "primeira-admin",
  "definir-dono",
  "trocar-dono",
  "redefinir-dona",
  "ligar-email",
  "conferir",
]);
/** Passos com o nome guardado e SEM execução (NÃO antes de qualquer rede,
 * trava ou estado). O `cadastro` só não está ligado: sai pelo script avulso
 * cadastro-da-loja.mjs, com a loja nascendo EM PREPARO (adormecida, fora do
 * portão de publicação), ordem de 02/12/2026. A `marca` e a `chave-do-plano`
 * dependem de a release alcançar loja só-OAuth, e isso está com o sócio
 * (CACA-PORTAO-LE-LOJA-NOVA-26-11: o portão de hoje entra nas lojas com o
 * login do dono, que nunca é membro da org da lojista). */
export const AGUARDANDO = Object.freeze({
  cadastro:
    "o passo cadastro ainda não está ligado neste comando: faça pelo scripts/frota/cadastro-da-loja.mjs, na ordem do roteiro (docs/runbooks/ligar-loja-nova.md, passo 7): primeiro o SQL da caderneta, com a loja nascendo EM PREPARO (nunca ativa); depois o endereco; e só então o script com --aplicar, num PR com revisão. Nada foi feito.",
  marca:
    "pendente: a marca (scripts/identidade-bootstrap.mjs) exige a chave de serviço da loja, que a IKCOUS não tem numa loja só-OAuth; e a loja só entra na frota depois do cadastro, que ainda não está ligado neste comando. Nada foi feito.",
  "chave-do-plano":
    "pendente: a chave do plano vai pelo instalar-chave-da-loja.yml, que só usa o segredo fixo do repositório e não alcança loja só-OAuth; aguarda a decisão da release para loja OAuth (CACA-PORTAO-LE-LOJA-NOVA). Nada foi feito.",
});
/** O OAuth da ORG CENTRAL (modelo de 01/12/2026): uma autorização só, do dono,
 * para a org "IKCOUS Lojas", guardada no cofre sob `chaveDoCofre` de
 * scripts/frota/org-central.json. `abrir`/`receber` por loja não existem mais. */
const USE_AUTORIZAR =
  "o acesso agora é UM só, da org central (a lojista não tem conta técnica): rode node scripts/frota/nova-loja.mjs autorizar --client-id <id> --redirect <url> --aplicar e depois autorizar --receber --aplicar. Nada foi feito.";
/** A chave do cofre da autorização da org (nunca o nome de uma loja). */
const chaveDaOrg = () => carregarOrgCentral().chaveDoCofre;

/** As lojas que já vendem: o dono delas é cadastrado pelo dono do produto
 * (docs/runbooks/definir-o-dono-da-loja.md, seção 3.3), nunca por este
 * comando. Recusadas pelo nome e pelo ref (de lojas.json e, de reserva, os
 * fixos abaixo: um lojas.json adulterado não tira a proteção). */
export const LOJAS_PROTEGIDAS = Object.freeze(["ikcous-publicada", "savy"]);
export const REFS_PROTEGIDOS = Object.freeze([
  "cafkrminfnokvgjqtkle", // ikcous-publicada (e o legado "loja")
  "gnjsrucsmjkajijrakzr", // savy
]);
/** Os alvos legados de teste (`classe: legado` em lojas.json) nunca são loja
 * aberta pelo nova-loja: o definir-dono os recusa pelo nome, por esta lista
 * fixa (um lojas.json adulterado não tira a proteção) e por toda chave
 * `legado` do lojas.json. */
export const LOJAS_LEGADAS = Object.freeze(["loja", "sandbox"]);
const recusaDoLegado = (nome, passo = "definir-dono") =>
  `a loja ${textoSeguro(nome, 40)} é um alvo legado de teste (classe legado em lojas.json): o ${passo} nunca roda nele, só em loja aberta pelo nova-loja. Nada foi feito.`;
/** Os passos que mexem na dona: as mesmas recusas (IKCOUS, Savy, legado). */
const PASSOS_DA_DONA = Object.freeze([
  "criar-dona",
  "redefinir-dona",
  "definir-dono",
  "trocar-dono",
]);
export const SIM = "SIM";
export const NAO = "NÃO";
export const INCERTO = "INCERTO";
const VEREDITOS = new Set([SIM, NAO, INCERTO]);

export const REGIAO = "sa-east-1";
export const PRAZO_ATIVO_MS = 5 * 60_000;
export const INTERVALO_CONSULTA_MS = 10_000;
const PRONTO = "ACTIVE_HEALTHY";
/** Estados de que o projeto não sai sozinho (provider Terraform da Supabase,
 * internal/provider/utils.go, lido em 26/11/2026): parar na hora. */
const STATUS_SEM_VOLTA = new Set([
  "INIT_FAILED",
  "REMOVED",
  "GOING_DOWN",
  "INACTIVE",
  "PAUSE_FAILED",
  "RESTORE_FAILED",
]);
export const MARCA_DA_FICHA = "ficha_da_loja_20261540000000";
/** Só leitura: a ficha id = 1, a marca da migration 20261540000000 e o
 * domínio (quem o grava é o passo dominio, logo depois da ficha). */
export const SQL_FICHA =
  "SELECT (SELECT count(*) FROM public.store_config WHERE id = 1)::int AS ficha, obj_description('public.store_config'::regclass, 'pg_class') AS marca, (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio_publico;";

const RE_ORG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RE_APELIDO = /^[A-Za-z][A-Za-z0-9 ._-]{0,29}$/;
const RE_STATUS = /^[A-Z_]{1,40}$/;
const RE_PUBLICAVEL = /^sb_publishable_[A-Za-z0-9_-]{8,200}$/;
const RE_LIMITE_GRATIS = /project limit|maximum limits/i;

const VERSAO_ESTADO = 1;
/** Data no formato EXATO de toISOString (o único que este comando grava). */
const ehDataIso = (v) =>
  typeof v === "string" &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const SITUACOES_DO_BANCO = new Set([
  "OK",
  "NADA_A_FAZER",
  "JA_INSTALADA",
  "RECUSADO",
  "FALHOU",
  "ESTADO_DESCONHECIDO",
  "LEITURA",
]);
const inteiro = (v) => Number.isSafeInteger(v) && v >= 0;
/** A lista branca do arquivo de estado: por passo, os ÚNICOS campos além de
 * `veredito` e `em`, cada um com a sua conferência. Nada aqui é segredo. */
export const CAMPOS_DO_ESTADO = Object.freeze({
  abrir: Object.freeze({}),
  receber: Object.freeze({}),
  // só o veredito: o endereco-livre só OLHA (nada é reservado), então não há
  // pedido nem reserva para provar
  "endereco-livre": Object.freeze({}),
  // postEm = a hora em que esta máquina PEDIU a reserva (só prova o pedido);
  // reservadoEm = a hora em que a reserva DELA voltou aceita (código 0 e
  // resposta legível): só ele prova a loja na retomada (C3). Estado antigo
  // só com postEm continua legível e vira INCERTO.
  endereco: Object.freeze({
    postEm: (v) => ehDataIso(v),
    reservadoEm: (v) => ehDataIso(v),
  }),
  "criar-projeto": Object.freeze({
    org: (v) => typeof v === "string" && RE_ORG.test(v),
    nome: (v) =>
      typeof v === "string" && /^ikcous-[a-z][a-z0-9-]{1,39}$/.test(v),
    ref: (v) => typeof v === "string" && RE_REF.test(v),
    status: (v) => typeof v === "string" && RE_STATUS.test(v),
    postEm: (v) => ehDataIso(v),
  }),
  banco: Object.freeze({
    situacao: (v) => SITUACOES_DO_BANCO.has(v),
    aplicadas: inteiro,
    total: inteiro,
  }),
  ficha: Object.freeze({}),
  // só o veredito: o domínio sai do slug, nunca do estado
  dominio: Object.freeze({}),
  segredos: Object.freeze({}),
  functions: Object.freeze({}),
  login: Object.freeze({}),
  // só o veredito: nem o e-mail nem a senha provisória entram aqui
  "criar-dona": Object.freeze({}),
  // só o veredito: nem o e-mail, nem o id, nem o hash, nem a senha entram aqui
  "redefinir-dona": Object.freeze({}),
  // só o veredito: o e-mail NUNCA entra aqui
  "primeira-admin": Object.freeze({}),
  // só o veredito: nem o id da dona entra aqui
  "definir-dono": Object.freeze({}),
  // só o veredito; `pedidoEm` é da troca em duas fases (antes da A15): só se
  // aceita na leitura, para um estado antigo não travar a loja, e a troca
  // nova substitui a entrada inteira (nunca o grava)
  "trocar-dono": Object.freeze({ pedidoEm: (v) => ehDataIso(v) }),
  // só o veredito: nem o segredo nem o hash do gancho entram aqui
  "ligar-email": Object.freeze({}),
});

export class ErroDoComando extends Error {
  constructor(mensagem, extra = {}) {
    super(mensagem);
    this.name = "ErroDoComando";
    this.codigo = extra.codigo ?? "ERRO";
  }
}

// ─── o estado local ─────────────────────────────────────────────────────────

/** %LOCALAPPDATA%\ikcous\frota\nova-loja (vizinha da pasta do cofre). */
export function pastaPadraoDoEstado(env = process.env) {
  return path.join(path.dirname(pastaPadraoDoCofre(env)), "nova-loja");
}

/** LANÇA se o objeto foge da forma ou da lista branca; não ecoa valor. */
export function conferirEstado(e, slug) {
  const recusa = (o_que) =>
    new ErroDoComando(
      `Estado da loja ${slug}: ${o_que} (nada foi gravado; valores não impressos).`,
      { codigo: "ESTADO_INVALIDO" },
    );
  if (e === null || typeof e !== "object" || Array.isArray(e))
    throw recusa("não é um objeto");
  const raiz = Object.keys(e).sort().join(",");
  if (raiz !== "passos,slug,versao")
    throw recusa("campos de raiz fora da lista");
  if (e.versao !== VERSAO_ESTADO || e.slug !== slug)
    throw recusa("versão ou loja diferente");
  const passos = e.passos;
  if (passos === null || typeof passos !== "object" || Array.isArray(passos))
    throw recusa("passos não é um objeto");
  for (const nome of Object.keys(passos)) {
    if (!Object.hasOwn(CAMPOS_DO_ESTADO, nome))
      throw recusa("passo fora da lista");
    const p = passos[nome];
    if (p === null || typeof p !== "object" || Array.isArray(p))
      throw recusa(`passo ${nome} não é um objeto`);
    const campos = CAMPOS_DO_ESTADO[nome];
    for (const [k, v] of Object.entries(p)) {
      if (k === "veredito") {
        if (!VEREDITOS.has(v)) throw recusa(`veredito inválido em ${nome}`);
      } else if (k === "em") {
        if (!ehDataIso(v)) throw recusa(`data inválida em ${nome}`);
      } else if (!Object.hasOwn(campos, k) || !campos[k](v)) {
        throw recusa(`campo fora da lista branca em ${nome}`);
      }
    }
  }
  return e;
}

/**
 * O estado em disco: <pasta>/<slug>.json, gravado de forma atômica (arquivo
 * novo + rename), e a trava <pasta>/<slug>.trava (criação exclusiva).
 * `abrirArquivo` existe para o teste simular disco que falha.
 */
export function criarEstadoEmArquivo({ pasta, abrirArquivo = open } = {}) {
  const raiz = exigirPastaSegura(pasta ?? pastaPadraoDoEstado());
  const arquivo = (slug, ext) => {
    if (typeof slug !== "string" || !RE_PROJETO.test(slug)) {
      throw new ErroDoComando("Estado: nome de loja inválido.");
    }
    return path.join(raiz, `${slug}.${ext}`);
  };
  return {
    async ler(slug) {
      let texto;
      try {
        texto = await readFile(arquivo(slug, "json"), "utf8");
      } catch (e) {
        if (e?.code === "ENOENT") return null;
        throw new ErroDoComando(
          `Estado: não consegui ler o arquivo da loja ${slug}.`,
        );
      }
      let e;
      try {
        e = JSON.parse(texto);
      } catch {
        e = null;
      }
      try {
        return conferirEstado(e, slug);
      } catch {
        throw new ErroDoComando(
          `Estado: o arquivo ${arquivo(slug, "json")} não está no formato esperado. Confira (ou apague, se a loja ainda não tem projeto) e rode de novo.`,
          { codigo: "ESTADO_INVALIDO" },
        );
      }
    },
    async gravar(slug, e) {
      conferirEstado(e, slug); // ANTES do disco
      await mkdir(raiz, { recursive: true });
      const final = arquivo(slug, "json");
      const temporario = `${final}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        const h = await abrirArquivo(temporario, "wx", 0o600);
        try {
          await h.writeFile(`${JSON.stringify(e, null, 2)}\n`, "utf8");
          await h.sync();
        } finally {
          await h.close();
        }
        await rename(temporario, final);
      } catch {
        await unlink(temporario).catch(() => {});
        throw new ErroDoComando(
          `Estado: não consegui gravar o arquivo da loja ${slug}; o anterior ficou como estava.`,
          { codigo: "ESTADO_NAO_GRAVOU" },
        );
      }
    },
    async travar(slug) {
      const caminho = arquivo(slug, "trava");
      await mkdir(raiz, { recursive: true });
      const marca = `${process.pid} ${new Date().toISOString()} ${randomBytes(8).toString("hex")}`;
      let h;
      try {
        h = await abrirArquivo(caminho, "wx", 0o600);
      } catch (e) {
        if (e?.code === "EEXIST") {
          throw new ErroDoComando(
            `Outro comando da loja ${slug} está rodando (trava ${caminho}). Se nenhum estiver, apague esse arquivo e repita.`,
            { codigo: "TRAVADO" },
          );
        }
        throw new ErroDoComando(
          `Estado: não consegui criar a trava da loja ${slug}.`,
        );
      }
      try {
        try {
          await h.writeFile(marca, "utf8");
        } finally {
          await h.close();
        }
      } catch {
        // O arquivo foi criado por NÓS (o "wx" acima), mas a marca não ficou
        // inteira: sem marca, o liberar() nunca o reconheceria e a loja
        // ficaria travada. Só é apagado se ainda for o nosso (vazio ou com um
        // pedaço do começo da nossa marca); outro conteúdo = alguém apagou o
        // nosso e travou depois, e esse fica. O mesmo do cofre-local; o erro
        // de baixo nível fica de fora (a mensagem dele carrega o caminho).
        let nossaSaiu = false;
        try {
          const atual = await readFile(caminho, "utf8");
          if (marca.startsWith(atual)) await unlink(caminho);
          nossaSaiu = true; // apagada agora, ou o que está lá não é a nossa
        } catch (e) {
          nossaSaiu = e?.code === "ENOENT";
        }
        throw new ErroDoComando(
          nossaSaiu
            ? `Estado: não consegui gravar a trava da loja ${slug}; nada ficou travado e nada foi feito. Repita o comando.`
            : `Estado: não consegui gravar a trava da loja ${slug} nem apagá-la; nada foi feito, e o próximo comando da loja vai dizer qual arquivo apagar.`,
          { codigo: "TRAVA_NAO_GRAVOU" },
        );
      }
      let solta = false;
      return async () => {
        if (solta) return;
        solta = true;
        const atual = await readFile(caminho, "utf8").catch(() => null);
        if (atual === marca) await unlink(caminho).catch(() => {});
      };
    },
  };
}

function estadoNovo(slug) {
  return { versao: VERSAO_ESTADO, slug, passos: {} };
}

/** Lê, junta os campos no passo e grava (com a data). */
async function registrar(d, slug, passo, campos, { apagar = [] } = {}) {
  const e = (await d.estado.ler(slug)) ?? estadoNovo(slug);
  e.passos[passo] = {
    ...(e.passos[passo] ?? {}),
    ...campos,
    em: new Date(d.agora()).toISOString(),
  };
  for (const p of apagar) delete e.passos[p];
  await d.estado.gravar(slug, e);
}

// ─── peças comuns ───────────────────────────────────────────────────────────

const b64url = (buf) =>
  Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function nomeSeguro(e) {
  const n = e?.name;
  return typeof n === "string" && /^[A-Za-z]{1,40}$/.test(n) ? n : "erro";
}

const resultado = (veredito, mensagem) => ({ veredito, mensagem });

/** Erro de módulo nosso: a mensagem é sem segredo por construção. Qualquer
 * outro: só o nome. ESTADO_DESCONHECIDO e cofre que não gravou = INCERTO. */
function resultadoDoErro(e) {
  const nosso =
    e instanceof ErroDaGestao ||
    e instanceof ErroDoCofre ||
    e instanceof ErroDoComando;
  const incerto =
    e?.codigo === ESTADO_DESCONHECIDO || e?.codigo === "COFRE_NAO_GRAVOU";
  return resultado(
    incerto ? INCERTO : NAO,
    nosso
      ? e.message
      : `erro inesperado (${nomeSeguro(e)}); a mensagem crua não é impressa.`,
  );
}

/** A fonte do access token da rodada: renova UMA vez (o acesso-oauth grava o
 * refresh novo no cofre antes de devolver) e reaproveita até 1 min antes de
 * vencer. Pedidos simultâneos esperam a mesma renovação. */
function fonteDeToken(acesso, slug, agora) {
  let atual = null;
  let emVoo = null;
  return async () => {
    if (
      atual &&
      (atual.expiraEm === null || agora() < atual.expiraEm - 60_000)
    ) {
      return atual.accessToken;
    }
    emVoo ??= acesso
      .renovar({ slug })
      .then((r) => {
        atual = r;
        return r;
      })
      .finally(() => {
        emVoo = null;
      });
    return (await emVoo).accessToken;
  };
}

/** fetch que só OBSERVA a recusa de POST /v1/projects por limite de projetos
 * grátis (o cliente da gestão não repassa o corpo de erro). Nada é impresso
 * do corpo: só a marca `limite` vira true. */
function fetchQueVeOLimite(fetchFn, sinal) {
  return async (url, init) => {
    const r = await fetchFn(url, init);
    if (
      init?.method === "POST" &&
      String(url) === `${API_GESTAO}/v1/projects` &&
      r.status >= 400 &&
      r.status < 500
    ) {
      try {
        if (RE_LIMITE_GRATIS.test(await r.clone().text())) sinal.limite = true;
      } catch {
        // corpo ilegível: sem marca, cai na mensagem genérica
      }
    }
    return r;
  };
}

function contexto(pedido, d) {
  const slug = pedido.slug;
  const acesso = criarAcessoOAuth({
    cofre: d.cofre,
    fetch: d.fetch,
    agora: d.agora,
  });
  const sinal = { limite: false };
  // a autorização é da ORG (uma só, sob a chave da org no cofre), nunca da loja
  const token = fonteDeToken(acesso, chaveDaOrg(), d.agora);
  const gestao = criarClienteGestao({
    token,
    fetch: fetchQueVeOLimite(d.fetch, sinal),
  });
  return { slug, acesso, gestao, sinal, token };
}

async function lerUmaEntrada(d, pergunta) {
  const t = await d.lerEntrada(pergunta);
  const limpo = typeof t === "string" ? t.trim() : "";
  if (limpo === "") {
    throw new ErroDoComando("A entrada veio vazia; nada foi feito.", {
      codigo: "ENTRADA_VAZIA",
    });
  }
  return limpo;
}

const orgDe = (o) =>
  typeof o?.slug === "string" ? o.slug : typeof o?.id === "string" ? o.id : "";
const projetoEhDaOrg = (p, org) =>
  p?.organization_slug === org || p?.organization_id === org;
const temOrgDeclarada = (p) =>
  typeof p?.organization_slug === "string" ||
  typeof p?.organization_id === "string";
const nomeDoProjeto = (slug) => `ikcous-${slug}`;
/** O nome DERIVADO do slug (modelo antigo: um segredo por loja). Nem a ficha
 * nem o cadastro-da-loja.mjs o gravam mais: os dois dão à loja nova o segredo
 * da org central (A9 do plano da org central, feito em 01/12/2026). Ele só
 * serve à régua do slug abaixo, a MESMA do cadastro (segredoDaLoja lá): o
 * segredo próprio que a loja teria fora da org cabe em RE_SEGREDO e não é o
 * nome do segredo da org. */
const segredoDoToken = (slug) =>
  `SUPABASE_ACCESS_TOKEN_${slug.toUpperCase().replace(/-/g, "_")}`;
/** Até onde o slug cabe no cadastro (lojas.cjs, RE_SEGREDO: sufixo de até 24;
 * o hífen vira sublinhado, um por um). */
export const TETO_DO_SLUG = 24;

/** Por que a loja não cabe no cadastro (null = cabe). O mesmo teste que o
 * cadastroGerado faz no fim, feito no abrir: falhar depois do projeto criado
 * deixaria uma loja que não se cadastra. */
function slugQueNaoCabe(slug) {
  // o segredo derivado (o próprio, se um dia a loja saísse da org) não pode ser
  // o NOME do segredo da org central (a loja `lojas`): o dono gravaria o token
  // dela por cima do da org e derrubaria todas as lojas da org
  const org = carregarOrgCentral();
  // nem o nome da chave do cofre da org: a loja leria e gravaria a autorização
  // da org inteira como se fosse a dela
  if (slug === org.chaveDoCofre) {
    return `a loja ${slug} tem o nome da chave do cofre da org central (scripts/frota/org-central.json): ela leria e gravaria a autorização da org inteira. Escolha outro nome e rode de novo; nada foi feito.`;
  }
  const segredoDaOrg = org.segredoDoGitHub;
  if (segredoDoToken(slug) === segredoDaOrg) {
    return `a loja ${slug} teria o segredo próprio ${segredoDaOrg}, que é o NOME do segredo da org central (scripts/frota/org-central.json): gravar o token dela nele derrubaria todas as lojas da org. Escolha outro nome e rode de novo; nada foi feito.`;
  }
  if (!RE_SEGREDO.test(segredoDoToken(slug))) {
    return `a loja ${slug} tem ${slug.length} caracteres e o limite é ${TETO_DO_SLUG}: a loja nova usa o segredo da org central, mas o nome dela ainda precisa caber no segredo próprio ${textoSeguro(segredoDoToken(slug), 80)} (a mesma régua do cadastro-da-loja.mjs), que aceita no máximo ${TETO_DO_SLUG} depois de SUPABASE_ACCESS_TOKEN_. Escolha um nome de até ${TETO_DO_SLUG} caracteres (letras minúsculas, dígitos e hífen) e rode de novo; nada foi feito.`;
  }
  // Com o slug em RE_PROJETO (^[a-z][a-z0-9-]{1,39}$), <slug>.vercel.app só
  // reprova no CHECK de frota_lojas.dominio_publico (20261141000000: cada
  // rótulo termina em letra ou dígito) se o slug terminar em hífen.
  if (slug.endsWith("-")) {
    return `o domínio ${slug}.vercel.app não passa no CHECK de frota_lojas (o nome da loja não pode terminar em hífen). Escolha outro nome e rode abrir de novo; nada foi feito.`;
  }
  return null;
}

// ─── abrir ──────────────────────────────────────────────────────────────────

// Resto do modelo antigo (uma autorização por loja): o despachante recusa o
// `abrir` antes de chegar aqui (USE_AUTORIZAR), então este texto não é impresso.
// No modelo central a lojista NÃO tem conta no Supabase: a loja mora na org
// central, paga pelo dono, e a autorização é UMA só, do dono (passoAutorizar).
function passosDaLojista(url, slug) {
  return [
    "Este passo é do modelo antigo e não é mais usado: a lojista NÃO tem conta no Supabase e não precisa fazer nada aqui.",
    `A loja ${slug} mora na organização central "IKCOUS Lojas", paga pelo dono; a autorização é uma só, do DONO.`,
    "Para o DONO, no navegador dele:",
    "  1. Abra este link:",
    `     ${url}`,
    '  2. Na tela "Authorize IKCOUS", confira que a organização marcada é a central "IKCOUS Lojas" (e só ela) e toque em "Authorize".',
    '  3. Na página seguinte aparece um código com o botão "Copiar". Copie.',
    "  Importante: a lojista nunca entra na organização; a IKCOUS só usa esta autorização.",
    "Depois, aqui: node scripts/frota/nova-loja.mjs autorizar --receber --aplicar   (cole o código quando ele pedir)",
  ].join("\n");
}

async function passoAbrir(pedido, d) {
  const { slug, clientId, redirect } = pedido;
  if (!clientId || !redirect) {
    return resultado(
      NAO,
      "abrir precisa de --client-id e --redirect (os do OAuth App de produção da IKCOUS).",
    );
  }
  const { acesso } = contexto(pedido, d);
  const clientSecret = await lerUmaEntrada(
    d,
    "Cole o client_secret do OAuth App da IKCOUS e tecle Enter: ",
  );
  const { url } = await acesso.abrir({
    slug,
    clientId,
    clientSecret,
    redirectUri: redirect,
  });
  // nova autorização pendente: o "receber" anterior deixa de valer
  await registrar(d, slug, "abrir", { veredito: SIM }, { apagar: ["receber"] });
  d.saida.out(passosDaLojista(url, slug));
  return resultado(
    SIM,
    `autorização pendente guardada no cofre da loja ${slug}; o link está acima.`,
  );
}

// ─── autorizar (a org central) ──────────────────────────────────────────────

function passosDoDono(url) {
  const org = carregarOrgCentral();
  return [
    "Para o DONO, no navegador dele (a conta Supabase da IKCOUS):",
    "  1. Abra este link:",
    `     ${url}`,
    `  2. Na tela "Authorize IKCOUS", confira que a organização marcada é "${org.nome}" (e só ela) e toque em "Authorize".`,
    '  3. Na página seguinte aparece um código com o botão "Copiar". Copie.',
    "Depois, aqui: node scripts/frota/nova-loja.mjs autorizar --receber --aplicar   (cole o código quando ele pedir)",
  ].join("\n");
}

async function passoAutorizar(pedido, d) {
  const chave = pedido.slug; // o despachante pôs a chave da org aqui
  const acesso = criarAcessoOAuth({
    cofre: d.cofre,
    fetch: d.fetch,
    agora: d.agora,
  });
  if (pedido.receber === true) {
    const org = d.orgCentral().slug;
    if (!org)
      return resultado(
        NAO,
        "Preencha o slug da organização central antes de receber a autorização.",
      );
    const e = await d.estado.ler(chave);
    if (e?.passos?.abrir?.veredito !== SIM) {
      return resultado(
        NAO,
        "a org central não tem autorização aberta: rode autorizar --aplicar antes.",
      );
    }
    const colado = await lerUmaEntrada(
      d,
      "Cole o código da autorização da org (ou o endereço inteiro) e tecle Enter: ",
    );
    let r;
    try {
      r = await acesso.receber({
        slug: chave,
        colado,
        conferirAcesso: (token) =>
          conferirOrganizacaoDaAutorizacao(token, org, d.fetch),
      });
    } catch (erro) {
      await registrar(d, chave, "receber", {
        veredito: resultadoDoErro(erro).veredito,
      });
      throw erro;
    }
    await registrar(d, chave, "receber", { veredito: SIM });
    const validade =
      r.expiraEm === null
        ? "validade não informada"
        : `vale até ${new Date(r.expiraEm).toISOString()}`;
    return resultado(
      SIM,
      `autorização da org recebida; o refresh está no cofre DPAPI sob ${chave} (o acesso desta rodada ${validade} e nunca é gravado).`,
    );
  }
  const { clientId, redirect } = pedido;
  if (!clientId || !redirect) {
    return resultado(
      NAO,
      "autorizar precisa de --client-id e --redirect (os do OAuth App da IKCOUS).",
    );
  }
  const clientSecret = await lerUmaEntrada(
    d,
    "Cole o client_secret do OAuth App da IKCOUS e tecle Enter: ",
  );
  const { url } = await acesso.abrir({
    slug: chave,
    clientId,
    clientSecret,
    redirectUri: redirect,
  });
  await registrar(
    d,
    chave,
    "abrir",
    { veredito: SIM },
    { apagar: ["receber"] },
  );
  d.saida.out(passosDoDono(url));
  return resultado(
    SIM,
    `autorização pendente da org guardada no cofre sob ${chave}; o link está acima.`,
  );
}

async function conferirOrganizacaoDaAutorizacao(token, org, fetch) {
  const refazer =
    "Abra uma nova autorização com autorizar --aplicar, selecione só a organização central e use um código novo. O arquivo do cofre fica como estava no início desta etapa.";
  let orgs;
  try {
    // receber ainda segura a trava do cofre. Use o access token da troca, sem renovar.
    orgs = await criarClienteGestao({ token, fetch }).pedir("organizacoes");
  } catch {
    throw new ErroDoComando(
      `Não consegui conferir a organização desta autorização. Confira a permissão de leitura de organizações do OAuth App. ${refazer}`,
      { codigo: ESTADO_DESCONHECIDO },
    );
  }
  if (!Array.isArray(orgs) || orgs.length !== 1 || orgs[0]?.slug !== org)
    throw new ErroDoComando(
      `A autorização precisa cobrir exatamente a organização central. ${refazer}`,
    );
}

// ─── receber ────────────────────────────────────────────────────────────────

async function passoReceber(pedido, d) {
  const { slug } = pedido;
  const e = await d.estado.ler(slug);
  if (e?.passos?.abrir?.veredito !== SIM) {
    return resultado(
      NAO,
      `a loja ${slug} não tem autorização aberta: rode abrir --aplicar antes.`,
    );
  }
  const { acesso } = contexto(pedido, d);
  const colado = await lerUmaEntrada(
    d,
    "Cole o código que a lojista mandou (ou o endereço inteiro) e tecle Enter: ",
  );
  let r;
  try {
    r = await acesso.receber({ slug, colado });
  } catch (erro) {
    await registrar(d, slug, "receber", {
      veredito: resultadoDoErro(erro).veredito,
    });
    throw erro;
  }
  await registrar(d, slug, "receber", { veredito: SIM });
  const validade =
    r.expiraEm === null
      ? "validade não informada"
      : `vale até ${new Date(r.expiraEm).toISOString()}`;
  return resultado(
    SIM,
    `autorização recebida; o refresh está no cofre DPAPI (o acesso desta rodada ${validade} e nunca é gravado).`,
  );
}

// ─── endereco (A11: reservar <slug>.vercel.app no projeto da Vercel) ────────

/** O projeto da IKCOUS na Vercel (scripts/frota/politica.json), conferido
 * ANTES de virar argumento: cada campo casa um formato fechado que nunca
 * começa por hífen nem tem espaço (nada vira opção da CLI). */
const RE_PROJETO_VERCEL = /^prj_[A-Za-z0-9]{1,64}$/;
const RE_TIME_VERCEL = /^team_[A-Za-z0-9]{1,64}$/;
const RE_ESCOPO_VERCEL = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** O host que se reserva: um rótulo (letra no começo, letra ou dígito no fim)
 * + .vercel.app. Conferido de novo antes do spawn, mesmo saindo do slug. */
const RE_HOST_DA_LOJA = /^[a-z][a-z0-9-]{0,61}[a-z0-9]\.vercel\.app$/;
/** Os códigos de erro da API da Vercel (corpo { error: { code } }) que dizem
 * "este endereço é de OUTRO projeto ou de OUTRA conta". O que a CLI imprime
 * de verdade num endereço alheio sai do ensaio M2; código fora daqui nunca
 * vira "escolha outro nome". */
export const CODIGOS_DE_ENDERECO_ALHEIO = new Set(["domain_already_in_use"]);
/** O código da leitura de um domínio que não está no projeto (GET 404). */
const CODIGO_FORA_DO_PROJETO = "not_found";
/** A CLI 53 não imprime o JSON do erro: todo HTTP fora de 2xx sai com código 1,
 * stdout vazio e, no stderr, `Error: <mensagem do servidor> (<status>)`, sem o
 * código (conferido no CLI 53.4.0 instalado; o GET medido em 08/12/2026).
 * Esta é a ÚNICA linha que vale como "fora do projeto". */
const FORA_DO_PROJETO_EM_TEXTO = "Error: Project Domain not found. (404)";
/** A recusa (4xx) de um pedido, e a linha de link que a CLI pode pôr abaixo. */
const RE_RECUSA_EM_TEXTO = /^Error: .+ \((4\d\d)\)$/;
const RE_LINHA_DE_LINK = /^[A-Za-z ]{1,40}: https:\/\/\S+$/;
const RE_CODIGO_DA_VERCEL = /^[a-z][a-z0-9_]{0,63}$/;

const REPETIR_O_ENDERECO = (slug) =>
  `Repetir node scripts/frota/nova-loja.mjs endereco --loja ${slug} --aplicar lê antes, e o endereço que ESTA loja já reservou é só conferido pelo porteiro (SIM sem reservar de novo se ele confirmar; se não confirmar, este comando NÃO desfaz uma reserva de rodada anterior: confira à mão). Não repita numa loja que já acordou (ativa): este comando não mexe em loja ativa.`;

/** O fim do INCERTO sem reserva aceita desta loja: quem conferir, e o
 * caminho de quem caiu no meio (o pedido foi dele): tirar o endereço do
 * projeto e repetir, que a rodada seguinte reserva de novo e só a reserva
 * aceita dá SIM. Nunca atalho para SIM sem POST aceito. */
const CONFERIR_QUEM_ADICIONOU = (slug, alvo) =>
  `Confira no painel da Vercel, no registro Activity do time (time ${alvo.escopo}, projeto ${alvo.id}), quem adicionou ${alvo.host} e quando. Se foi você, nesta loja (o registro de adição é seu): tire ${alvo.host} do projeto em Settings > Domains e repita node scripts/frota/nova-loja.mjs endereco --loja ${slug} --aplicar; a próxima rodada reserva de novo e confirma. Se não foi este operador nesta loja, escolha outro nome.`;

/** O alvo na Vercel: { alvo } ou { r } (NÃO, nada rodou). */
export function alvoNaVercel(d, slug) {
  let p;
  try {
    p = d.politica()?.projetoVercel;
  } catch {
    p = undefined;
  }
  const casa = (re, v) => typeof v === "string" && re.test(v);
  if (
    !casa(RE_PROJETO_VERCEL, p?.id) ||
    !casa(RE_TIME_VERCEL, p?.time) ||
    !casa(RE_ESCOPO_VERCEL, p?.escopo)
  ) {
    return {
      r: resultado(
        NAO,
        "scripts/frota/politica.json não tem projetoVercel com id (prj_…), time (team_…) e escopo (o slug do time) no formato: nada foi enviado à Vercel.",
      ),
    };
  }
  const host = dominioDaLoja(slug);
  if (!RE_HOST_DA_LOJA.test(host)) {
    return {
      r: resultado(
        NAO,
        "o endereço da loja saiu fora do formato; nada foi enviado à Vercel.",
      ),
    };
  }
  return { alvo: { id: p.id, time: p.time, escopo: p.escopo, host } };
}

/**
 * C3 (decisão da hub, 26/11): endereço de loja apagada NUNCA é reaproveitado.
 * Devolve o motivo de recusa (NÃO) ou null. Recusa, sem rede:
 *  - slug no lojas.json com `aposentada: true`;
 *  - slug no lojas.json que não é a retomada desta MESMA loja (o estado local
 *    tem o pedido de reserva desta máquina E o ref do criar-projeto igual ao
 *    do lojas.json);
 *  - o host em politica.json (enderecosDeReserva, enderecosEsperados) ou no
 *    enderecoDeReserva de um canal de canais-de-backend.json.
 * Ilegível = ErroDoComando ESTADO_DESCONHECIDO (INCERTO): sem conferir, não segue.
 */
function enderecoOcupadoNoCadastro(d, slug, e) {
  const host = dominioDaLoja(slug);
  let lojas;
  let canais;
  let politica;
  try {
    lojas = d.lojasBrutas()?.lojas;
    canais = d.canaisBrutos()?.canais;
    politica = d.politica();
    if (
      lojas === null ||
      typeof lojas !== "object" ||
      canais === null ||
      typeof canais !== "object" ||
      politica === null ||
      typeof politica !== "object"
    )
      throw new Error("forma");
  } catch {
    throw new ErroDoComando(
      "não consegui ler scripts/frota/lojas.json, canais-de-backend.json e politica.json para conferir que o endereço não é de outra loja (nem de loja apagada); nada foi enviado à Vercel.",
      { codigo: ESTADO_DESCONHECIDO },
    );
  }
  if (Object.hasOwn(lojas, slug)) {
    const l = lojas[slug];
    if (l?.aposentada === true) {
      return `a loja ${slug} está aposentada no lojas.json: o endereço ${host} é de uma loja encerrada e nunca é reaproveitado (decisão C3; as clientes dela ainda podem ter o link). Escolha outro nome. Nada foi enviado à Vercel.`;
    }
    const retomada =
      ehDataIso(e?.passos?.endereco?.postEm) &&
      typeof l?.ref === "string" &&
      e?.passos?.["criar-projeto"]?.ref === l.ref;
    if (!retomada) {
      return `a loja ${slug} já existe no lojas.json e o estado local não prova que é esta mesma loja: o endereço ${host} é dela. Escolha outro nome. Nada foi enviado à Vercel.`;
    }
    return null;
  }
  const ocupados = new Set();
  for (const x of politica.enderecosDeReserva ?? []) ocupados.add(x);
  for (const x of politica.enderecosEsperados ?? []) {
    ocupados.add(x?.dominio);
    ocupados.add(x?.para);
  }
  for (const c of Object.values(canais)) ocupados.add(c?.enderecoDeReserva);
  if (ocupados.has(host)) {
    return `o endereço ${host} já é de outra loja (politica.json ou canais-de-backend.json). Escolha outro nome. Nada foi enviado à Vercel.`;
  }
  return null;
}

/** O JSON que a CLI imprimiu (sem as linhas <claude-code-hint> que ela
 * intercala); undefined se não for JSON. Nunca ecoa o texto. */
export function jsonDaCli(texto) {
  const limpo = String(texto ?? "")
    .split("\n")
    .filter((l) => !/^<claude-code-hint\b/.test(l))
    .join("\n")
    .trim();
  if (limpo === "") return undefined;
  try {
    return JSON.parse(limpo);
  } catch {
    return undefined;
  }
}

/** O código de erro da Vercel na saída da CLI (stdout ou stderr), se legível. */
export function codigoDaVercel(s) {
  const j = jsonDaCli(s?.saida) ?? jsonDaCli(s?.erro);
  const c = j?.error?.code;
  return typeof c === "string" && RE_CODIGO_DA_VERCEL.test(c) ? c : null;
}

/** As linhas com texto da saída da CLI, sem as <claude-code-hint>. */
const linhasDaCli = (texto) =>
  String(texto ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^<claude-code-hint\b/.test(l));

/** As linhas do erro em texto (código 1 e nada no stdout), ou []. */
const erroEmTexto = (s) =>
  s?.codigo === 1 && linhasDaCli(s.saida).length === 0
    ? linhasDaCli(s.erro)
    : [];

/** O status 4xx de uma recusa em texto, ou null. Nunca ecoa o texto. */
export function statusDaRecusaEmTexto(s) {
  const [primeira, ...resto] = erroEmTexto(s);
  const m = RE_RECUSA_EM_TEXTO.exec(primeira ?? "");
  return m && resto.every((l) => RE_LINHA_DE_LINK.test(l))
    ? Number(m[1])
    : null;
}

const argsDaLeitura = (a) => [
  "api",
  `/v9/projects/${a.id}/domains/${a.host}?teamId=${a.time}`,
  "-X",
  "GET",
  "--raw",
  "--scope",
  a.escopo,
];
export const argsDaReserva = (a) => [
  "api",
  `/v10/projects/${a.id}/domains?teamId=${a.time}`,
  "-X",
  "POST",
  "-f",
  `name=${a.host}`,
  "--raw",
  "--scope",
  a.escopo,
];

const argsDoDesfazer = (a) => [
  "api",
  `/v9/projects/${a.id}/domains/${a.host}?teamId=${a.time}`,
  "-X",
  "DELETE",
  "--raw",
  "--scope",
  a.escopo,
  // a CLI 53 pede confirmação em todo DELETE e, sem terminal, nem o manda. Só
  // este pedido a pula: um host conferido, que ESTA rodada acabou de reservar.
  "--dangerously-skip-permissions",
];

/** Lê o domínio no projeto: { noProjeto, verificado } ou { ilegivel }. */
export async function lerEnderecoNoProjeto(d, a) {
  let s;
  try {
    s = await d.vercel(argsDaLeitura(a));
  } catch {
    return { ilegivel: "a CLI da Vercel não respondeu" };
  }
  if (s?.codigo === 0) {
    const j = jsonDaCli(s.saida);
    if (j?.name === a.host && j?.projectId === a.id) {
      return { noProjeto: true, verificado: j.verified === true };
    }
    return { ilegivel: "a leitura do domínio voltou fora do formato" };
  }
  const [linha, ...resto] = erroEmTexto(s);
  if (
    codigoDaVercel(s) === CODIGO_FORA_DO_PROJETO ||
    (linha === FORA_DO_PROJETO_EM_TEXTO && resto.length === 0)
  ) {
    return { noProjeto: false };
  }
  return { ilegivel: "a leitura do domínio falhou sem um código legível" };
}

// ─── a loja EM PREPARO: caderneta e porteiro (decisão de 02/12/2026) ────────

/** O que a caderneta mostra, atestado na linha de comando: <estado>:<ref>. */
const RE_CADERNETA_ATESTADA = /^(adormecida|ativa|encerrada):([a-z]{20})$/;
const ESTADO_EM_PREPARO = "adormecida";

/**
 * O leitor PADRÃO da caderneta (só a linha de comando real o usa; o teste e uma
 * leitura futura injetam `d.lerCaderneta`). A caderneta mora num banco que só o
 * MCP da sessão alcança e este comando não tem a chave dele: o que ele aceita é
 * o atestado de quem rodou o SELECT de conferência do cadastro-da-loja
 * (`--caderneta <estado>:<ref>`). Contrato de `d.lerCaderneta(slug, pedido)`:
 * { estado, ref } da linha, null se a loja não está lá, ou LANÇA se não leu.
 * O atestado NÃO é a prova final: o porteiro, depois da reserva, é.
 */
async function lerCadernetaPadrao(_slug, pedido) {
  const m = RE_CADERNETA_ATESTADA.exec(String(pedido?.caderneta ?? ""));
  if (m) return { estado: m[1], ref: m[2] };
  throw new ErroDoComando(
    "a caderneta da frota só se lê pelo MCP da sessão (este comando não tem acesso a ela): rode o SELECT de conferência que o cadastro-da-loja.mjs imprime (node scripts/frota/estado-da-loja.mjs --ver --loja <slug> também serve) e repita este comando com --caderneta <estado>:<ref> (o estado e o project_ref que ele mostrou).",
    { codigo: ESTADO_DESCONHECIDO },
  );
}

/** A linha da loja na caderneta: { linha: { estado, ref } }, { semLinha } ou
 * { erro } (sem segredo). Nunca lança. */
async function lerLinhaDaCaderneta(d, pedido) {
  let l;
  try {
    l = await d.lerCaderneta(pedido.slug, pedido);
  } catch (erro) {
    return { erro: porque(erro) };
  }
  if (l === null || l === undefined) return { semLinha: true };
  if (
    typeof l !== "object" ||
    typeof l.estado !== "string" ||
    !RE_REF.test(String(l.ref))
  ) {
    return { erro: "a leitura da caderneta voltou fora do formato." };
  }
  return { linha: { estado: l.estado, ref: l.ref } };
}

/** A porta do `endereco`: a loja JÁ existe na caderneta, ADORMECIDA e com o ref
 * do projeto desta loja. Qualquer outra coisa = o resultado (nada é reservado). */
async function exigirLojaEmPreparo(d, pedido, ref) {
  const { slug } = pedido;
  const nada = "Nada foi reservado.";
  const c = await lerLinhaDaCaderneta(d, pedido);
  if (c.erro) {
    return resultado(
      INCERTO,
      `não consegui ler a caderneta: ${c.erro} ${nada}`,
    );
  }
  if (c.semLinha) {
    return resultado(
      NAO,
      `a loja ${slug} não está na caderneta (frota_lojas): o endereço só é reservado DEPOIS de a loja existir adormecida lá (em preparo). Rode o SQL que o cadastro-da-loja.mjs imprime, pelo MCP, e repita. ${nada}`,
    );
  }
  if (c.linha.ref !== ref) {
    return resultado(
      NAO,
      `a caderneta mostra a loja ${slug} com o ref ${c.linha.ref}, e o estado local tem o ref ${ref}: não é a mesma loja. ${nada}`,
    );
  }
  if (c.linha.estado !== ESTADO_EM_PREPARO) {
    return resultado(
      NAO,
      `a caderneta mostra a loja ${slug} ${textoSeguro(c.linha.estado, 20)}, e a loja nova tem de estar ADORMECIDA (em preparo, fora do portão) antes de o endereço existir: ativa, o portão a cobraria pronta. ${nada}`,
    );
  }
  return null;
}

/** Depois da reserva: o endereço responde 503 "adormecida" COM o ref desta
 * loja (o contrato do porteiro, o mesmo que a sonda do portão exige em todas
 * as amostras)? { ok } ou { ok: false, motivo, ativa } (sem segredo nem cru);
 * `ativa` = o porteiro serviu a página da loja (200, x-ikcous-porteiro ok, nas
 * amostras que concordam): a loja já está no ar. */
async function porteiroDaLojaEmPreparo(d, host, ref) {
  let sonda;
  try {
    sonda = await d.sondar(host);
  } catch {
    return {
      ok: false,
      motivo: `o endereço ${host} não respondeu à conferência do porteiro (rede).`,
    };
  }
  const fora = lojaForaDoAr(sonda);
  if (fora && fora.estado === ESTADO_EM_PREPARO && fora.ref === ref) {
    return { ok: true };
  }
  const f = sonda?.ficha;
  const ativa =
    f?.status === 200 && f?.porteiro === "ok" && f?.estavel !== false;
  const visto = f
    ? `HTTP ${textoSeguro(f.status, 6)}, x-ikcous-porteiro ${textoSeguro(f.porteiro, 30)}, x-ikcous-estado ${textoSeguro(f.estado, 30)}, x-ikcous-ref ${textoSeguro(f.refPorteiro, 24)}${f.estavel === false ? ", amostras divergentes" : ""}`
    : "nenhuma resposta legível";
  return {
    ok: false,
    ativa,
    motivo: `o porteiro NÃO respondeu "loja adormecida" (503) com o ref desta loja (${ref}) em ${host}: veio ${visto}.`,
  };
}

/** Grava o desfeito provado: NÃO, o pedido (postEm) fica e a prova de reserva
 * (reservadoEm) SAI, para a retomada nunca tomar o endereço por nosso. */
async function gravarEnderecoDesfeito(d, slug, r) {
  try {
    const atual = (await d.estado.ler(slug)) ?? estadoNovo(slug);
    const postEm = atual.passos.endereco?.postEm;
    atual.passos.endereco = {
      veredito: r.veredito,
      ...(ehDataIso(postEm) ? { postEm } : {}),
      em: new Date(d.agora()).toISOString(),
    };
    await d.estado.gravar(slug, atual);
  } catch (erro) {
    return resultado(r.veredito, `${r.mensagem} ${porque(erro)}`);
  }
  return r;
}

/** O porteiro discordou: tira o endereço do projeto (DELETE) e só diz "desfeito"
 * se a RELEITURA prova que ele saiu; sem essa prova = INCERTO mandando tirar à
 * mão, porque o endereço no projeto sem a loja na caderneta trava a frota. */
async function desfazerAReserva(d, slug, alvo, motivo, fechar) {
  const { host } = alvo;
  try {
    await d.vercel(argsDoDesfazer(alvo));
  } catch {
    // quem diz se saiu é a releitura, nunca a resposta do DELETE
  }
  const depois = await lerEnderecoNoProjeto(d, alvo);
  if (depois.noProjeto === false) {
    return await gravarEnderecoDesfeito(
      d,
      slug,
      resultado(
        NAO,
        `${motivo} A reserva de ${host} foi DESFEITA (a releitura confirma que o endereço saiu do projeto): nada ficou no ar. Confira a caderneta e repita node scripts/frota/nova-loja.mjs endereco --loja ${slug} --aplicar.`,
      ),
    );
  }
  return await fechar(
    resultado(
      INCERTO,
      `${motivo} Tentei desfazer a reserva e NÃO consegui provar que ${host} saiu do projeto (${depois.ilegivel ?? "ele continua no projeto"}). Com o endereço lá e a loja fora do portão, uma versão que rodar pode travar a frota: tire ${host} do projeto em Settings > Domains e repita node scripts/frota/nova-loja.mjs endereco --loja ${slug} --aplicar.`,
    ),
  );
}

/**
 * endereco-livre: o endereço <slug>.vercel.app está livre? SÓ OLHA — antes do
 * criar-projeto, sem reservar nada (um nome reservado e devolvido volta para a
 * fila pública, por isso não se "pega e devolve"). Lê o cadastro (lojas.json,
 * politica.json, canais) e o NOSSO projeto da Vercel (uma leitura GET). LIMITE:
 * nome que é de OUTRA conta da Vercel só aparece quando a reserva é pedida (o
 * passo endereco, que o trata como NÃO "escolha outro nome"); a leitura não vê
 * fora do nosso projeto.
 */
async function passoEnderecoLivre(pedido, d) {
  const { slug } = pedido;
  if (typeof d.vercel !== "function") {
    return resultado(
      NAO,
      "esta rodada não tem a CLI da Vercel (só a linha de comando a liga). Nada foi feito.",
    );
  }
  const { alvo, r: semAlvo } = alvoNaVercel(d, slug);
  if (semAlvo) return semAlvo;
  const e = await d.estado.ler(slug);
  const ocupado = enderecoOcupadoNoCadastro(d, slug, e);
  if (ocupado) return resultado(NAO, ocupado);
  const { host } = alvo;
  const repetir = `Repetir node scripts/frota/nova-loja.mjs endereco-livre --loja ${slug} --aplicar é seguro: só lê.`;
  const antes = await lerEnderecoNoProjeto(d, alvo);
  if (antes.ilegivel) {
    return await fecharPasso(
      d,
      slug,
      "endereco-livre",
      resultado(
        INCERTO,
        `${antes.ilegivel}; nada foi reservado, e sem a leitura não digo se ${host} está livre. ${repetir}`,
      ),
      repetir,
    );
  }
  if (antes.noProjeto) {
    return await fecharPasso(
      d,
      slug,
      "endereco-livre",
      resultado(
        NAO,
        `o endereço ${host} está ocupado: já está no projeto da Vercel. Escolha outro nome para a loja. Nada foi reservado.`,
      ),
      repetir,
    );
  }
  return await fecharPasso(
    d,
    slug,
    "endereco-livre",
    resultado(
      SIM,
      `o endereço ${host} está livre no cadastro e no nosso projeto da Vercel; nada foi reservado. (Nome que é de OUTRA conta da Vercel só aparece ao reservar, no passo endereco.)`,
    ),
    repetir,
  );
}

async function passoEndereco(pedido, d) {
  const { slug } = pedido;
  if (typeof d.vercel !== "function") {
    return resultado(
      NAO,
      "esta rodada não tem a CLI da Vercel (só a linha de comando a liga). Nada foi feito.",
    );
  }
  if (typeof d.sondar !== "function") {
    return resultado(
      NAO,
      "esta rodada não tem a conferência do porteiro (só a linha de comando a liga): sem ela não há como saber se o endereço reservado serve a loja em preparo. Nada foi reservado.",
    );
  }
  const { alvo, r: semAlvo } = alvoNaVercel(d, slug);
  if (semAlvo) return semAlvo;
  const e = await d.estado.ler(slug);
  const ocupado = enderecoOcupadoNoCadastro(d, slug, e);
  if (ocupado) return resultado(NAO, ocupado);
  // a ordem nova (02/12/2026): o endereço só nasce DEPOIS de a loja existir
  // adormecida na caderneta; o ref do projeto é o que a caderneta e o porteiro
  // têm de mostrar
  const cp = e?.passos?.["criar-projeto"];
  if (cp?.veredito !== SIM || typeof cp.ref !== "string") {
    return resultado(
      NAO,
      "rode criar-projeto --aplicar até dar SIM antes: o endereço só é reservado depois de a loja existir (o ref do projeto é o que a caderneta e o porteiro têm de mostrar). Nada foi reservado.",
    );
  }
  const ref = cp.ref;
  const semCaderneta = await exigirLojaEmPreparo(d, pedido, ref);
  if (semCaderneta) return semCaderneta;
  const { host } = alvo;
  // o pedido de reserva que ESTA máquina mandou para ESTA loja (postEm) só
  // prova que ela pediu; a reserva DELA aceita (reservadoEm) é que prova que
  // o endereço no projeto é desta loja: nem de uma loja apagada (C3), nem de
  // outra máquina que pediu o mesmo nome junto e ganhou a corrida
  const pedidoDestaLoja = ehDataIso(e?.passos?.endereco?.postEm);
  const reservaDestaLoja = ehDataIso(e?.passos?.endereco?.reservadoEm);
  const fechar = (r, campos) =>
    fecharPasso(d, slug, "endereco", r, REPETIR_O_ENDERECO(slug), campos);
  // o SIM só sai com o porteiro dizendo "loja adormecida" com o ref desta
  // loja. O DESFAZER vale SÓ para a janela que ESTA rodada abriu (o POST desta
  // execução voltou aceito: o endereço não existia, então nada servia por ele e
  // tirá-lo devolve o estado de antes; a loja nova nem está ativa por
  // construção do caminho). Endereço que já existia antes (retomada) NUNCA é
  // desfeito aqui: pode ser de loja que já acordou, e tirar o endereço dela a
  // tira do ar; o porteiro discordando ou sem amostra (rede do operador) = NÃO
  // ou INCERTO sem tocar a Vercel.
  const confirmarOPorteiro = async (mensagemSim, campos, { desta } = {}) => {
    const visto = await porteiroDaLojaEmPreparo(d, host, ref);
    if (!visto.ok && desta === true) {
      return await desfazerAReserva(d, slug, alvo, visto.motivo, (r) =>
        fechar(r, campos),
      );
    }
    if (!visto.ok) {
      // sem gravar: o SIM de uma rodada anterior não é desmentido por uma
      // conferência que pode ter falhado do lado de cá
      if (visto.ativa) {
        return resultado(
          NAO,
          `${visto.motivo} Esta loja já está ativa (o porteiro serve a página dela): este comando não mexe em loja ativa e NÃO tirou o endereço ${host} do projeto. Não repita o endereco numa loja que já acordou.`,
        );
      }
      return resultado(
        INCERTO,
        `${visto.motivo} O endereço ${host} já estava no projeto antes desta rodada, então este comando NÃO o desfaz (pode ser de uma loja que já está no ar). Nada foi tirado da Vercel. Confira à mão: o estado da loja na caderneta (estado-da-loja.mjs --ver --loja ${slug}) e o painel da Vercel; só tire o endereço do projeto se a loja ainda estiver em preparo.`,
      );
    }
    return await fechar(
      resultado(
        SIM,
        `${mensagemSim} O porteiro respondeu 503 adormecida com o ref ${ref} (a loja está em preparo, fora do portão).`,
      ),
      campos,
    );
  };

  const antes = await lerEnderecoNoProjeto(d, alvo);
  if (antes.ilegivel) {
    return await fechar(
      resultado(
        INCERTO,
        `${antes.ilegivel} (antes de reservar); nada foi reservado. ${REPETIR_O_ENDERECO(slug)}`,
      ),
    );
  }
  if (antes.noProjeto) {
    if (!pedidoDestaLoja) {
      return await fechar(
        resultado(
          INCERTO,
          `o endereço ${host} já está no projeto da Vercel, mas o estado local não tem o pedido de reserva desta loja: pode ser o de uma loja apagada, que nunca se reaproveita (C3). Nada foi reservado; confira de quem é antes de seguir.`,
        ),
      );
    }
    if (!reservaDestaLoja) {
      return await fechar(
        resultado(
          INCERTO,
          `o endereço ${host} já está no projeto da Vercel e esta máquina pediu a reserva dele, mas a reserva dela nunca voltou aceita: outra máquina pode ter pedido o mesmo nome ao mesmo tempo e ficado com ele; ou o pedido desta caiu no meio (prazo estourado ou Ctrl+C com a reserva já feita), ou o estado local não conseguiu gravar a resposta aceita. Nada foi reservado nesta rodada. ${CONFERIR_QUEM_ADICIONOU(slug, alvo)}`,
        ),
      );
    }
    if (!antes.verificado) {
      return await fechar(
        resultado(
          INCERTO,
          `o endereço ${host} está no projeto, mas a Vercel ainda não o verificou (verified false): ele não serve a loja. ${REPETIR_O_ENDERECO(slug)}`,
        ),
      );
    }
    return await confirmarOPorteiro(
      `o endereço ${host} já está reservado no projeto da Vercel para esta loja; nada foi reservado de novo.`,
    );
  }

  // o estado registra o pedido ANTES de ele sair: não gravou = nada sai (NÃO).
  // A entrada inteira é substituída: um reservadoEm de rodada anterior não
  // prova a reserva deste pedido novo
  {
    const atual = (await d.estado.ler(slug)) ?? estadoNovo(slug);
    const agora = new Date(d.agora()).toISOString();
    atual.passos.endereco = { veredito: INCERTO, postEm: agora, em: agora };
    await d.estado.gravar(slug, atual);
  }
  d.saida.out(
    `endereco: ${host} não está no projeto. Plano: reservar pela CLI da Vercel (escopo ${alvo.escopo}) e reler.`,
  );
  let reserva;
  try {
    reserva = await d.vercel(argsDaReserva(alvo));
  } catch {
    reserva = null; // o processo não respondeu: o pedido pode ter saído
  }
  // a reserva é DESTA máquina só se voltou aceita: código 0 e o domínio
  // criado, legível, com este host neste projeto. Só então o estado ganha
  // o reservadoEm (na mesma gravação do veredito, em todo fechamento daqui)
  const j = reserva?.codigo === 0 ? jsonDaCli(reserva.saida) : undefined;
  const minha = j?.name === host && j?.projectId === alvo.id;
  const campos = minha
    ? { reservadoEm: new Date(d.agora()).toISOString() }
    : {};
  const depois = await lerEnderecoNoProjeto(d, alvo);
  if (depois.ilegivel) {
    return await fechar(
      resultado(
        INCERTO,
        `o pedido de reserva saiu, mas ${depois.ilegivel} (na releitura): sem ela não digo SIM nem NÃO. ${REPETIR_O_ENDERECO(slug)}`,
      ),
      campos,
    );
  }
  if (depois.noProjeto) {
    if (!minha) {
      return await fechar(
        resultado(
          INCERTO,
          `o endereço ${host} está no projeto, mas a resposta da reserva desta rodada não veio aceita e legível: nada prova que a reserva foi desta máquina. Outra máquina pode ter pedido o mesmo nome ao mesmo tempo, ou o pedido desta caiu no meio (prazo estourado ou Ctrl+C com a reserva já feita). ${CONFERIR_QUEM_ADICIONOU(slug, alvo)}`,
        ),
      );
    }
    if (!depois.verificado) {
      return await fechar(
        resultado(
          INCERTO,
          `o endereço ${host} entrou no projeto, mas a Vercel não o verificou (verified false): ele não serve a loja. ${REPETIR_O_ENDERECO(slug)}`,
        ),
        campos,
      );
    }
    return await confirmarOPorteiro(
      `o endereço ${host} está reservado no projeto da Vercel (conferido por releitura).`,
      campos,
      { desta: minha },
    );
  }
  // a releitura PROVA que nada ficou no projeto
  const codigo = reserva ? codigoDaVercel(reserva) : null;
  if (reserva?.codigo !== 0 && codigo !== null) {
    if (CODIGOS_DE_ENDERECO_ALHEIO.has(codigo)) {
      return await fechar(
        resultado(
          NAO,
          `o endereço ${host} é de outro projeto ou de outra conta da Vercel (${codigo}): escolha outro nome para a loja e comece de novo pelo endereco. Nada ficou no projeto.`,
        ),
      );
    }
    return await fechar(
      resultado(
        NAO,
        `a Vercel recusou reservar ${host} (${codigo}); a releitura confirma que nada ficou no projeto.`,
      ),
    );
  }
  const status = reserva ? statusDaRecusaEmTexto(reserva) : null;
  if (status !== null) {
    // 409 (API da Vercel): de outro projeto ou conta, nome não permitido ou
    // projeto em transferência; a CLI 53 não diz qual deles
    return await fechar(
      resultado(
        NAO,
        status === 409
          ? `a Vercel recusou reservar ${host} (HTTP 409): o endereço é de outro projeto ou conta, o nome não é permitido ou o projeto está em transferência. Escolha outro nome para a loja e comece de novo pelo endereco. Nada ficou no projeto.`
          : `a Vercel recusou reservar ${host} (HTTP ${status}); a releitura confirma que nada ficou no projeto.`,
      ),
    );
  }
  return await fechar(
    resultado(
      INCERTO,
      `a resposta da reserva de ${host} não diz o que houve e a releitura não o acha no projeto. ${REPETIR_O_ENDERECO(slug)}`,
    ),
    campos, // a reserva aceita com a releitura atrasada guarda o reservadoEm
  );
}

/** O runner real da CLI `vercel` (só a linha de comando o liga): execFile
 * SEM shell, o CLI resolvido como no portão (resolverCliVercel: no Windows,
 * node + vc.js), argumentos separados. Resolve { codigo, saida, erro } com o
 * código de saída do processo; rejeita só se ele não rodou ou estourou o prazo. */
export function rodarVercelPeloCli({ env = process.env } = {}) {
  let cli = null;
  return (args) =>
    new Promise((resolve, reject) => {
      try {
        cli ??= resolverCliVercel({ env });
      } catch {
        reject(new Error("CLI vercel não encontrado no PATH"));
        return;
      }
      execFile(
        cli.comando,
        [...cli.prefixo, ...args],
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env },
        (erro, stdout, stderr) => {
          if (erro && !Number.isInteger(erro.code)) {
            reject(new Error("a CLI vercel não rodou até o fim"));
            return;
          }
          resolve({
            codigo: erro ? erro.code : 0,
            saida: String(stdout ?? ""),
            erro: String(stderr ?? ""),
          });
        },
      );
    });
}

// ─── criar-projeto ──────────────────────────────────────────────────────────

/** A senha do banco: a que já está no cofre (POST anterior que pode ter
 * falhado) ou uma nova, forte, gravada no cofre ANTES de ser usada. */
async function senhaDoBanco(d, slug) {
  const atual = await d.cofreDoBanco.ler(slug);
  if (typeof atual === "string" && /^[A-Za-z0-9_-]{40,}$/.test(atual)) {
    return atual;
  }
  const nova = b64url(d.aleatorio(32));
  if (nova.length < 40) {
    throw new ErroDoComando(
      "o gerador aleatório não devolveu bytes suficientes para a senha do banco.",
    );
  }
  await d.cofreDoBanco.gravar(slug, nova);
  return nova;
}

async function esperarAtivo(gestao, ref, org, d) {
  const inicio = d.agora();
  for (;;) {
    const p = await gestao.pedir("projeto", { ref });
    const status =
      typeof p?.status === "string" && RE_STATUS.test(p.status)
        ? p.status
        : "ILEGIVEL";
    if (temOrgDeclarada(p) && !projetoEhDaOrg(p, org)) {
      return {
        status,
        ...resultado(
          NAO,
          `PARAR: o projeto ${ref} não é da organização ${org}. Nada foi instalado.`,
        ),
      };
    }
    if (status === PRONTO) {
      return {
        status,
        ...resultado(
          SIM,
          `projeto ${ref} pronto (ACTIVE_HEALTHY) em ${REGIAO}.`,
        ),
      };
    }
    if (STATUS_SEM_VOLTA.has(status)) {
      const explicacao =
        status === "INIT_FAILED"
          ? "o Supabase não conseguiu montar o projeto"
          : status === "REMOVED"
            ? "o projeto foi removido"
            : "o projeto está num estado de que não sai sozinho";
      return {
        status,
        ...resultado(
          NAO,
          `PARAR: ${explicacao} (${status}). Nada foi instalado no banco. O comando não apaga nem recria projeto sozinho: o que fazer com ${ref} é decisão do dono, com a lojista olhando o painel do Supabase.`,
        ),
      };
    }
    if (d.agora() - inicio >= PRAZO_ATIVO_MS) {
      return {
        status,
        ...resultado(
          INCERTO,
          `o projeto ${ref} não ficou ACTIVE_HEALTHY em ${PRAZO_ATIVO_MS / 60_000} min (último status: ${status}). Rode criar-projeto de novo daqui a pouco: a retomada só confere o status, não cria outro projeto.`,
        ),
      };
    }
    await d.dormir(INTERVALO_CONSULTA_MS);
  }
}

const MENSAGEM_LIMITE =
  "PARAR: o Supabase recusou criar o projeto por causa do limite de projetos do plano. Isso quer dizer que a organização central da IKCOUS deixou de ser Pro, ou que a fatura dela está atrasada. Quem resolve é o dono, no painel da organização central (Billing): a lojista não tem conta no Supabase e não tem nada a fazer. Nenhum projeto foi criado. Depois que o dono resolver, rode criar-projeto de novo.";

/** Depois que o POST do projeto saiu, o estado local que não grava NÃO prova
 * que "nada mudou" (achado da revisão do C1): o projeto pode ter nascido, e
 * quem o acha é a retomada, pelo nome. Antes do POST, a falha do estado
 * continua NÃO (nada saiu). */
async function passoCriarProjeto(pedido, d) {
  const marca = { postSaiu: false };
  try {
    return await criarProjeto(pedido, d, marca);
  } catch (erro) {
    if (marca.postSaiu && erro?.codigo === "ESTADO_NAO_GRAVOU") {
      return resultado(
        INCERTO,
        `${erro.message} Mas o pedido de criação do projeto já tinha saído: o projeto ${nomeDoProjeto(pedido.slug)} PODE ter sido criado. Rode criar-projeto de novo — a retomada procura o projeto pelo nome antes de criar (não cria outro), e a senha do banco no cofre é a mesma.`,
      );
    }
    throw erro;
  }
}

/**
 * O ref é de OUTRA loja? (null = não é.) Na org central UM token alcança todas
 * as lojas, a IKCOUS e a Savy inclusive: um projeto alheio nunca é adotado
 * (criar-projeto) nem escrito (todo passo que escreve, A8). Alheio = os refs
 * fixos da IKCOUS e da Savy; o ref (ou refDasFunctions) de qualquer OUTRA chave
 * do lojas.json; um canal de canais-de-backend.json que não é desta loja. A
 * própria loja já cadastrada passa. Ilegível = ErroDoComando
 * ESTADO_DESCONHECIDO (INCERTO): sem conferir, não segue.
 */
export function refAlheio(d, slug, ref) {
  if (REFS_PROTEGIDOS.includes(ref))
    return `o projeto ${ref} é de uma loja que já vende (IKCOUS ou Savy)`;
  let lojas;
  let canais;
  try {
    lojas = d.lojasBrutas()?.lojas;
    canais = d.canaisBrutos()?.canais;
    if (
      lojas === null ||
      typeof lojas !== "object" ||
      canais === null ||
      typeof canais !== "object"
    )
      throw new Error("forma");
  } catch {
    throw new ErroDoComando(
      "não consegui ler scripts/frota/lojas.json e canais-de-backend.json para conferir que o projeto não é de outra loja; nada foi feito.",
      { codigo: ESTADO_DESCONHECIDO },
    );
  }
  for (const [nome, l] of Object.entries(lojas)) {
    if (nome === slug) continue;
    if (l?.ref === ref || l?.refDasFunctions === ref)
      return `o projeto ${ref} é da loja ${textoSeguro(nome, 40)} do lojas.json`;
  }
  if (Object.hasOwn(canais, ref)) {
    const c = Reflect.get(canais, ref);
    if (c?.functions !== slug && c?.migrations !== slug)
      return `o projeto ${ref} é um canal de outra loja em canais-de-backend.json`;
  }
  return null;
}

/** Os passos que escrevem na loja (ou dependem de escrever): a guarda do
 * refAlheio vale para todos, antes de rede, entrada, cofre e estado (A8). */
const PASSOS_QUE_ESCREVEM = Object.freeze([
  "endereco",
  "banco",
  "ficha",
  "dominio",
  "segredos",
  "functions",
  "login",
  "criar-dona",
  "redefinir-dona",
  "primeira-admin",
  "definir-dono",
  "trocar-dono",
  "ligar-email",
  "marca",
  "chave-do-plano",
]);

async function criarProjeto(pedido, d, marca) {
  const { slug } = pedido;
  // sem --org: a org CENTRAL (scripts/frota/org-central.json)
  const org = pedido.org ?? d.orgCentral().slug;
  if (!org) {
    return resultado(
      NAO,
      "org central ainda não criada: o slug de scripts/frota/org-central.json está null (preenchido na B2, depois da assinatura). Nada foi feito.",
    );
  }
  const e = await d.estado.ler(slug);
  const anterior = e?.passos?.["criar-projeto"] ?? {};
  if (anterior.org && anterior.org !== org) {
    return resultado(
      NAO,
      `PARAR: o estado desta loja diz organização ${anterior.org}, e foi pedida ${org}. Nada foi feito.`,
    );
  }
  const nome = nomeDoProjeto(slug);
  const { gestao, sinal } = contexto(pedido, d);

  const orgs = await gestao.pedir("organizacoes");
  const visiveis = Array.isArray(orgs) ? orgs.map(orgDe) : [];
  if (!(visiveis.length === 1 && visiveis[0] === org)) {
    return resultado(
      NAO,
      `PARAR: a autorização tem de cobrir exatamente a organização ${org}. Autorize de novo escolhendo só a organização certa (autorizar). Nenhum projeto foi criado.`,
    );
  }

  let ref = anterior.ref;
  if (!ref) {
    const lista = await gestao.pedir("projetos");
    if (!Array.isArray(lista)) {
      return resultado(
        INCERTO,
        "a lista de projetos veio fora do formato; nada foi criado. Rode de novo.",
      );
    }
    const doNome = lista.filter(
      (p) => p?.name === nome && projetoEhDaOrg(p, org),
    );
    if (doNome.length > 1) {
      return resultado(
        NAO,
        `PARAR: há ${doNome.length} projetos chamados ${nome} na organização ${org}; não sei qual é o da loja. Nada foi criado.`,
      );
    }
    const alheio =
      doNome.length === 1 && RE_REF.test(String(doNome[0].ref))
        ? refAlheio(d, slug, doNome[0].ref)
        : null;
    if (alheio) {
      return resultado(
        NAO,
        `PARAR: ${alheio}, e se chama ${nome} na organização ${org}: nunca adoto o banco de outra loja. Nada foi feito.`,
      );
    }
    if (doNome.length === 1 && RE_REF.test(String(doNome[0].ref))) {
      ref = doNome[0].ref;
      await registrar(d, slug, "criar-projeto", {
        veredito: INCERTO,
        org,
        nome,
        ref,
      });
    } else {
      const dbPass = await senhaDoBanco(d, slug);
      // o estado registra a tentativa ANTES do POST (sem a senha)
      await registrar(d, slug, "criar-projeto", {
        veredito: INCERTO,
        org,
        nome,
        postEm: new Date(d.agora()).toISOString(),
      });
      let criado;
      marca.postSaiu = true;
      try {
        criado = await gestao.pedir("projetos", {
          metodo: "POST",
          corpo: {
            name: nome,
            organization_slug: org,
            db_pass: dbPass,
            region_selection: { type: "specific", code: REGIAO },
          },
        });
      } catch (erro) {
        let r;
        if (sinal.limite) r = resultado(NAO, MENSAGEM_LIMITE);
        else if (erro?.status === 402)
          r = resultado(
            NAO,
            "PARAR: o Supabase recusou com HTTP 402 (fatura atrasada na organização central da IKCOUS, ou o plano não comporta o projeto). O dono confere Billing no painel da organização central (a lojista não tem conta no Supabase). Nenhum projeto foi criado.",
          );
        else if (
          erro?.codigo === ESTADO_DESCONHECIDO ||
          (Number.isInteger(erro?.status) && erro.status >= 500)
        )
          r = resultado(
            INCERTO,
            `${erro instanceof ErroDaGestao ? erro.message : "a resposta do Supabase não veio"} O projeto PODE ter sido criado: rode criar-projeto de novo — a retomada procura o projeto ${nome} pelo nome antes de criar, e a senha do banco no cofre é a mesma.`,
          );
        else r = resultadoDoErro(erro);
        await registrar(d, slug, "criar-projeto", { veredito: r.veredito });
        return r;
      }
      if (!RE_REF.test(String(criado?.ref))) {
        await registrar(d, slug, "criar-projeto", { veredito: INCERTO });
        return resultado(
          INCERTO,
          `o Supabase aceitou o pedido mas não devolveu um ref legível. Rode criar-projeto de novo: a retomada procura ${nome} pelo nome antes de criar.`,
        );
      }
      ref = criado.ref;
      await registrar(d, slug, "criar-projeto", {
        veredito: INCERTO,
        ref,
        ...(RE_STATUS.test(String(criado.status))
          ? { status: criado.status }
          : {}),
      });
    }
  }

  let espera;
  try {
    espera = await esperarAtivo(gestao, ref, org, d);
  } catch (erro) {
    const r = resultadoDoErro(erro);
    // o projeto existe (ref no estado): falha de leitura nunca é NÃO definitivo
    const v = r.veredito === NAO && erro?.status !== 404 ? INCERTO : r.veredito;
    await registrar(d, slug, "criar-projeto", { veredito: v });
    return resultado(
      v,
      `${r.mensagem} (o projeto ${ref} está no estado local; rode criar-projeto de novo para conferir o status, sem criar outro)`,
    );
  }
  await registrar(d, slug, "criar-projeto", {
    veredito: espera.veredito,
    status: espera.status === "ILEGIVEL" ? "UNKNOWN" : espera.status,
  });
  return resultado(espera.veredito, espera.mensagem);
}

// ─── banco ──────────────────────────────────────────────────────────────────

/** O contrato de erro do instalador: "sql" SÓ para erro do próprio Postgres
 * (HTTP 400 com SQLSTATE no corpo: a transação do envelope voltou inteira).
 * Todo o resto (gateway, 401/403, 5xx, prazo, rede) é estado desconhecido.
 * Status HTTP inteiro (100–599) e `retryAfter` sanitizado são preservados no
 * erro de transporte para o backoff de HTTP 429 do instalador. */
export function erroParaOInstalador(e) {
  const msg =
    e instanceof ErroDaGestao || e instanceof ErroDoComando
      ? e.message
      : `falha (${nomeSeguro(e)})`;
  if (
    e instanceof ErroDaGestao &&
    e.codigo === "HTTP" &&
    e.status === 400 &&
    typeof e.sqlstate === "string"
  ) {
    return Object.assign(new Error(msg), {
      tipo: "sql",
      codigo: e.sqlstate,
      status: e.status,
    });
  }
  const extra = {
    tipo: "transporte",
    codigo: typeof e?.codigo === "string" ? e.codigo : undefined,
  };
  if (
    typeof e?.status === "number" &&
    Number.isInteger(e.status) &&
    e.status >= 100 &&
    e.status <= 599
  ) {
    extra.status = e.status;
  }
  const retryAfter = sanitizarRetryAfter(e?.retryAfter);
  if (retryAfter !== null) {
    extra.retryAfter = retryAfter;
  }
  return Object.assign(new Error(msg), extra);
}

export function clienteDoInstalador(gestao, ref) {
  return {
    async consultar(sql) {
      try {
        return await gestao.consultarBanco(ref, sql);
      } catch (e) {
        throw erroParaOInstalador(e);
      }
    },
  };
}

/** O passo anterior precisa estar SIM (com o ref) no estado local. */
async function projetoPronto(d, slug, exigido) {
  const e = await d.estado.ler(slug);
  const cp = e?.passos?.["criar-projeto"];
  if (cp?.veredito !== SIM || !cp.ref) {
    return {
      falta: `rode criar-projeto --aplicar até dar SIM antes de ${exigido}.`,
    };
  }
  return { estado: e, ref: cp.ref, org: cp.org };
}

/** A loja já está no cadastro da frota (lojas.json)? Ilegível = INCERTO:
 * sem saber, o instalador não decide entre ele e o portão da release. */
function lojaNaFrota(d, slug) {
  let lojas;
  try {
    lojas = d.lojasBrutas()?.lojas;
  } catch {
    lojas = null;
  }
  if (lojas === null || typeof lojas !== "object" || Array.isArray(lojas)) {
    throw new ErroDoComando(
      "não consegui ler scripts/frota/lojas.json para saber se a loja já está no cadastro da frota; nada foi enviado ao banco.",
      { codigo: ESTADO_DESCONHECIDO },
    );
  }
  return Object.hasOwn(lojas, slug);
}

/** O banco lido mostra a instalação deste instalador de pé: marca concluída,
 * public com tabelas e ledger com versões. Recusa com isso não é dano. */
const instalacaoDePe = (e) =>
  e?.marca === "concluida" &&
  Number.isInteger(e?.tabelasEmPublic) &&
  e.tabelasEmPublic > 0 &&
  Array.isArray(e?.versoesNoLedger) &&
  e.versoesNoLedger.length > 0;

/** As migrations que o banco pode instalar: só as do commit APROVADO da
 * release (HEAD == topo do ramo da release, a MESMA exigência do passo
 * functions), lidas do commit e nunca da árvore (lote 573). Sem isso, um
 * checkout de outra branch levaria uma migration não juntada ao banco de uma
 * loja nova e sujaria o ledger dela para sempre. Recusa = { r } (NÃO), antes
 * de qualquer pedido ao Supabase e sem gravar nada, nem no estado: o SIM que
 * já existia fica (nada mudou no banco). */
async function migrationsAprovadas(d) {
  const nada =
    "Nada foi enviado ao banco e o estado desta loja não mudou: o banco só instala as migrations do commit aprovado da release (o mesmo que o functions publica).";
  let topo;
  try {
    topo = await commitAprovado(d.git);
  } catch (e) {
    const motivo =
      e instanceof RecusaDoCommit
        ? e.message.replace(/\.?$/, ".")
        : "o commit aprovado da release não foi conferido.";
    return { r: resultado(NAO, `RECUSADO: ${motivo} ${nada}`) };
  }
  try {
    const arquivos = d.arquivos(topo);
    if (!Array.isArray(arquivos)) throw new Error("fora do formato");
    return { topo, arquivos };
  } catch {
    return {
      r: resultado(
        NAO,
        `não consegui ler as migrations do commit aprovado ${topo} pelo git (confira que o git funciona nesta pasta). ${nada}`,
      ),
    };
  }
}

async function passoBanco(pedido, d) {
  const { slug } = pedido;
  const pre = await projetoPronto(d, slug, "banco");
  if (pre.falta) return resultado(NAO, pre.falta);
  const aprovadas = await migrationsAprovadas(d);
  if (aprovadas.r) return aprovadas.r;
  const { arquivos } = aprovadas;
  const { gestao } = contexto(pedido, d);
  const p = await gestao.pedir("projeto", { ref: pre.ref });
  if (p?.status !== PRONTO) {
    const r = resultado(
      INCERTO,
      `o projeto ${pre.ref} não está ACTIVE_HEALTHY agora (${RE_STATUS.test(String(p?.status)) ? p.status : "status ilegível"}); nada foi enviado ao banco. Rode criar-projeto e depois banco de novo.`,
    );
    await registrar(d, slug, "banco", {
      veredito: r.veredito,
      situacao: "LEITURA",
    });
    return r;
  }
  // O ritmo da Management API (120 pedidos/min por projeto; ver
  // INTERVALO_MINIMO_MS no instalador) vale para TODA consulta deste passo,
  // as leituras de antes e de depois inclusive, no relógio do passo.
  const ritmo = { agora: d.agora, esperar: d.dormir };
  const cliente = clienteComRitmo(clienteDoInstalador(gestao, pre.ref), ritmo);
  let antes;
  try {
    antes = await lerEstado(cliente);
  } catch (e) {
    const r = resultado(
      INCERTO,
      `não consegui ler o estado do banco (${String(e?.message ?? e).slice(0, 300)}); nada foi enviado.`,
    );
    await registrar(d, slug, "banco", {
      veredito: INCERTO,
      situacao: "LEITURA",
    });
    return r;
  }
  // A loja do cadastro da frota recebe migration nova pelo portão da release
  // (aplicar-migrations.yml); só a que ainda está sendo instalada por aqui
  // recebe as novas do fim pelo instalador (lote 566).
  const opcoes = { atualizarConcluida: !lojaNaFrota(d, slug) };
  const plano = planejarInstalacao(antes, arquivos, opcoes);
  const r = await instalar(cliente, plano, { aplicar: true, ritmo });
  if (
    r.estado === "RECUSADO" &&
    pre.estado?.passos?.banco?.veredito === SIM &&
    instalacaoDePe(antes)
  ) {
    // recusa que não indica dano (checkout velho, loja do cadastro atrasada,
    // banco que mudou no meio): nada foi gravado e a instalação continua de
    // pé, então o SIM gravado fica — rebaixá-lo travaria todos os passos
    // seguintes para sempre (lote 566)
    return resultado(
      NAO,
      `${r.mensagem} O SIM do banco desta loja foi mantido: a instalação continua de pé (marca concluída, ${antes.versoesNoLedger.length} versões no ledger) e nada foi gravado nesta rodada.`,
    );
  }
  const aplicadas = Array.isArray(r.aplicados) ? r.aplicados.length : 0;
  let veredito;
  let mensagem = r.mensagem;
  let total = Number.isSafeInteger(plano.total) ? plano.total : 0;
  if (["OK", "NADA_A_FAZER", "JA_INSTALADA"].includes(r.estado)) {
    // a conferência da fila INTEIRA: relê o banco e replaneja; só "já
    // instalada" (marca concluída + ledger == fila) é SIM
    let depois;
    try {
      depois = await lerEstado(cliente);
    } catch (e) {
      depois = null;
      veredito = INCERTO;
      mensagem = `${r.mensagem} Mas a releitura do banco falhou (${String(e?.message ?? e).slice(0, 200)}): sem ela não digo SIM. Rode banco de novo.`;
    }
    if (depois) {
      const conf = planejarInstalacao(depois, arquivos, opcoes);
      total = conf.total;
      if (conf.acao === "ja_instalada") {
        veredito = SIM;
        mensagem = `${r.mensagem} Conferido: as ${conf.total} migrations da fila estão no ledger e a instalação está marcada como concluída.`;
      } else {
        veredito = NAO;
        mensagem = `${r.mensagem} Mas a conferência não fecha: ${conf.motivo}`;
      }
    }
  } else if (
    r.estado === "ESTADO_DESCONHECIDO" ||
    (r.estado === "FALHOU" && r.releituraFalhou === true)
  ) {
    // envio sem resposta, ou envios certos sem a releitura que os confere:
    // pode ter ficado, então não é NÃO (achado da revisão do C1)
    veredito = INCERTO;
  } else {
    veredito = NAO;
  }
  await registrar(d, slug, "banco", {
    veredito,
    situacao: SITUACOES_DO_BANCO.has(r.estado) ? r.estado : "FALHOU",
    aplicadas,
    total,
  });
  return resultado(veredito, mensagem);
}

// ─── ficha ──────────────────────────────────────────────────────────────────

const literal = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** A entrada de lojas.json, só como TEXTO. O SQL da caderneta NÃO sai daqui
 * (02/12/2026): um INSERT em frota_lojas deixaria a loja ATIVA e o portão a
 * cobraria pronta; quem o gera é o cadastro-da-loja.mjs (a loja nasce em
 * preparo, numa transação). */
function cadastroGerado({ slug, ref, apelido, lojasBrutas }) {
  // o abrir já recusa o slug que não cabe; esta é a mesma conferência de novo
  // (loja aberta antes desta trava existir)
  const naoCabe = slugQueNaoCabe(slug);
  if (naoCabe) throw new ErroDoComando(naoCabe);
  // modelo da org central (01/12/2026): toda loja nova da org usa o MESMO
  // segredo do GitHub, o da org (org-central.json, segredoDoGitHub; o único
  // que o lojas.cjs aceita repetido). O SUPABASE_ACCESS_TOKEN_<SLUG> era do
  // modelo antigo (um token por conta de lojista).
  const segredo = carregarOrgCentral().segredoDoGitHub;
  const entrada = {
    ref,
    classe: "assinante",
    apelido,
    segredoDoToken: segredo,
    functionsNomeadas: true,
  };
  const bruto = lojasBrutas;
  const jaTem =
    bruto?.lojas && typeof bruto.lojas === "object"
      ? Object.hasOwn(bruto.lojas, slug)
      : false;
  if (jaTem) {
    if (JSON.stringify(bruto.lojas[slug]) !== JSON.stringify(entrada)) {
      throw new ErroDoComando(
        `lojas.json já tem uma loja ${slug} com outros valores; o cadastro decide (nada gerado).`,
      );
    }
  } else {
    try {
      validarCadastro({ ...bruto, lojas: { ...bruto.lojas, [slug]: entrada } });
    } catch (e) {
      throw new ErroDoComando(
        `a entrada gerada não passa na validação de lojas.json: ${String(e?.message ?? e).slice(0, 300)}`,
      );
    }
  }
  return {
    json: JSON.stringify({ [slug]: entrada }, null, 2),
    jaTem,
  };
}

/** A linha de SQL_FICHA, ou null se veio fora do formato. */
function linhaDaFicha(linhas) {
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    !l ||
    !Number.isInteger(l.ficha) ||
    !(l.marca === null || typeof l.marca === "string") ||
    !(l.dominio_publico === null || typeof l.dominio_publico === "string")
  ) {
    return null;
  }
  return l;
}

async function passoFicha(pedido, d) {
  const { slug } = pedido;
  const e = await d.estado.ler(slug);
  if (e?.passos?.banco?.veredito !== SIM) {
    return resultado(NAO, "rode banco --aplicar até dar SIM antes da ficha.");
  }
  const pre = await projetoPronto(d, slug, "ficha");
  if (pre.falta) return resultado(NAO, pre.falta);
  const apelido = pedido.nome ?? slug;
  if (!RE_APELIDO.test(apelido)) {
    return resultado(
      NAO,
      "o apelido da loja (o slug, ou --nome) tem de ter até 30 caracteres, começando por letra: passe --nome.",
    );
  }
  const { gestao } = contexto(pedido, d);
  const linhas = await gestao.consultarBanco(pre.ref, SQL_FICHA, {
    somenteLeitura: true,
  });
  const l = linhaDaFicha(linhas);
  if (!l) {
    const r = resultado(INCERTO, "a leitura da ficha voltou fora do formato.");
    await registrar(d, slug, "ficha", { veredito: INCERTO });
    return r;
  }
  if (l.ficha !== 1) {
    await registrar(d, slug, "ficha", { veredito: NAO });
    return resultado(
      NAO,
      "a ficha (public.store_config id = 1) não existe: a migration 20261540000000_a_loja_nova_nasce_com_a_ficha estava na fila do banco? Sem a ficha a loja fica em manutenção (503).",
    );
  }
  if (l.marca !== MARCA_DA_FICHA) {
    await registrar(d, slug, "ficha", { veredito: INCERTO });
    return resultado(
      INCERTO,
      "a ficha id = 1 existe, mas sem a marca da migration 20261540000000 (comentário de store_config): não foi o caminho esperado que a criou. Conferir antes de cadastrar.",
    );
  }
  const chaves = await gestao.pedir("chaves", { ref: pre.ref });
  const publicaveis = Array.isArray(chaves)
    ? chaves
        .filter((k) => k?.type === "publishable")
        .map((k) => k.api_key)
        .filter((v) => typeof v === "string" && RE_PUBLICAVEL.test(v))
    : [];
  if (publicaveis.length !== 1) {
    await registrar(d, slug, "ficha", { veredito: INCERTO });
    return resultado(
      INCERTO,
      `a ficha está certa, mas não achei UMA chave publishable (sb_publishable_…) do projeto ${pre.ref} (achei ${publicaveis.length}); o SQL da caderneta não foi gerado.`,
    );
  }
  const gerado = cadastroGerado({
    slug,
    ref: pre.ref,
    apelido,
    lojasBrutas: d.lojasBrutas(),
  });
  d.saida.out(
    [
      `Ficha conferida: store_config id = 1 com a marca ${MARCA_DA_FICHA}; dominio_publico ${l.dominio_publico === null ? "vazio (o próximo passo, dominio --aplicar, grava o domínio)" : "já preenchido"}.`,
      "Caderneta da frota (frota_lojas): a loja NASCE EM PREPARO (adormecida, fora do portão), nunca ativa. Este passo NÃO imprime o INSERT de propósito: sozinho ele deixaria a loja ATIVA e o portão trava a publicação de todas as lojas. O SQL certo (uma transação: INSERT, a porta ativa -> adormecida, COMMIT) é do cadastro-da-loja.mjs, que exige o --sha da release no ar e a --chave-publica; este comando só imprime (sem --aplicar não grava nada):",
      `node scripts/frota/cadastro-da-loja.mjs --loja ${slug} --projeto ${pre.ref} --nome "${apelido}" --chave-publica ${publicaveis[0]} --sha <sha da release no ar>`,
      `Entrada de scripts/frota/lojas.json (NÃO GRAVADA${gerado.jaTem ? "; já está igual no arquivo" : ""}; o cadastro grava e roda lojas-nos-workflows.cjs --escrever):`,
      gerado.json,
    ].join("\n"),
  );
  await registrar(d, slug, "ficha", { veredito: SIM });
  return resultado(
    SIM,
    "ficha conferida; entrada de lojas.json gerada acima e o comando do cadastro-da-loja (o SQL da caderneta, a loja nasce em preparo) apontado, sem executar.",
  );
}

// ─── peças dos passos que chamam os scripts B ───────────────────────────────

/** O domínio da loja nova: o mesmo que o cadastro grava em frota_lojas
 * (cadastroGerado). Só o host, sem https://. */
const dominioDaLoja = (slug) => `${slug}.vercel.app`;

/** O endereço que a loja USA, para o conferir: o do canal dela no cadastro
 * (o endereco-com-nome.mjs o troca pelo nome da lojista); sem canal desta loja
 * legível, <slug>.vercel.app. */
export function dominioNoCadastro(d, slug, ref) {
  try {
    const canais = d.canaisBrutos()?.canais;
    const c = Object.hasOwn(canais, ref) ? Reflect.get(canais, ref) : null;
    const host = String(c?.enderecoDeReserva);
    if (c?.nome === slug && RE_HOST_DA_LOJA.test(host)) return host;
  } catch {
    // cadastro ilegível: vale o endereço de nascença
  }
  return dominioDaLoja(slug);
}

/** Os scripts B, rodados à mão, mandam "rodar de novo SEM --aplicar" para ler
 * o estado. Pelo nova-loja isso não lê nada (sem --aplicar é ENSAIO, 0
 * fetch): quem lê sem gravar aqui é o conferir (achado ANOTADO do C3). */
function semMandarTirarOAplicar(texto, slug) {
  return String(texto).replace(
    /(r)ode de novo sem (?:--)?aplicar/gi,
    (_t, r) =>
      `${r}ode node scripts/frota/nova-loja.mjs conferir --loja ${slug} --aplicar (só leitura: não grava nada)`,
  );
}

/** Registra o veredito de um passo que PODE ter escrito. Estado que não
 * grava (ou qualquer erro aqui) não desfaz o que o banco fez: SIM sem o
 * estado vira INCERTO, e o resto fica como está. `campos` (da lista branca)
 * vão na MESMA gravação do veredito. */
async function fecharPasso(d, slug, passo, r, repetir, campos = {}) {
  try {
    await registrar(d, slug, passo, { ...campos, veredito: r.veredito });
  } catch (erro) {
    return resultado(
      r.veredito === SIM ? INCERTO : r.veredito,
      `${r.mensagem} ${porque(erro)} ${repetir}`,
    );
  }
  return r;
}

// ─── dominio ────────────────────────────────────────────────────────────────

/**
 * A ÚNICA escrita do passo dominio: UMA instrução (atômica sozinha: erro do
 * Postgres = nada gravado). A guarda `AND dominio_publico IS NULL` faz o
 * UPDATE nunca sobrescrever um domínio que alguém gravou entre a leitura e
 * a escrita (o veredito vem da releitura). Sem SET ROLE: a trava
 * dominio_publico_so_muda_pela_frota (20261140000000/20261150000000) deixa
 * passar a sessão SEM papel de usuário no JWT e com o GUC role fora de
 * anon/authenticated (conexão direta: 'none'); prova viva em
 * tests/banco/o-nova-loja-grava-o-dominio-viva.cjs. O host sai do slug
 * (RE_PROJETO: só minúsculas, dígitos e hífen), mesmo assim por literal().
 */
export function sqlDoDominio(slug) {
  return `UPDATE public.store_config SET dominio_publico = ${literal(dominioDaLoja(slug))} WHERE id = 1 AND dominio_publico IS NULL;`;
}

const REPETIR_O_DOMINIO = (slug) =>
  `Repetir node scripts/frota/nova-loja.mjs dominio --loja ${slug} --aplicar é seguro: ele lê antes, e o domínio já gravado dá SIM sem escrever.`;

/** O erro do UPDATE → resultado. Só um erro do PRÓPRIO Postgres (SQLSTATE no
 * corpo) prova que a instrução não gravou; o resto é INCERTO. */
function resultadoDoErroDoDominio(e, slug) {
  const sqlstate =
    e instanceof ErroDaGestao && e.codigo === "HTTP" ? e.sqlstate : undefined;
  if (typeof sqlstate !== "string") {
    return resultado(
      INCERTO,
      `a resposta do UPDATE não diz se gravou (${porque(e)}). ${REPETIR_O_DOMINIO(slug)}`,
    );
  }
  if (sqlstate === "42501") {
    return resultado(
      NAO,
      "o banco recusou o UPDATE por permissão (SQLSTATE 42501): o esperado é a trava dominio_publico_so_muda_pela_frota (DOMINIO_PUBLICO_SO_MUDA_PELA_FROTA), que só deixa gravar quem não tem papel de usuário no JWT (anon/authenticated); a resposta da API não traz o texto do erro, então pode ser também falta de privilégio na tabela. Nada foi gravado. Esta API não passou como sessão da frota: não improvise outro caminho (nem SQL Editor, nem chave de serviço); volte a decisão ao programador.",
    );
  }
  if (sqlstate === "23514") {
    return resultado(
      NAO,
      `o banco recusou o domínio ${dominioDaLoja(slug)} pelo CHECK de store_config (SQLSTATE 23514); nada foi gravado.`,
    );
  }
  return resultado(
    NAO,
    `o banco recusou o UPDATE (SQLSTATE ${sqlstate}); nada foi gravado.`,
  );
}

/** O que a ficha diz do domínio: { l } (a linha conferida) ou { r } (o
 * resultado de parar). Só leitura. */
async function lerDominio(gestao, ref, quando) {
  let linhas;
  try {
    linhas = await gestao.consultarBanco(ref, SQL_FICHA, {
      somenteLeitura: true,
    });
  } catch (erro) {
    return {
      r: resultado(
        INCERTO,
        `não consegui ler a ficha ${quando}: ${porque(erro)}`,
      ),
    };
  }
  const l = linhaDaFicha(linhas);
  if (!l) {
    return {
      r: resultado(
        INCERTO,
        `a leitura da ficha ${quando} voltou fora do formato.`,
      ),
    };
  }
  if (l.ficha !== 1) {
    return {
      r: resultado(
        NAO,
        "a ficha (public.store_config id = 1) não existe: rode ficha --aplicar até dar SIM antes do dominio.",
      ),
    };
  }
  return { l };
}

const outroDominio = (valor, esperado) =>
  `a ficha já declara OUTRO domínio (${textoSeguro(valor, 80)}), não ${esperado}: não sobrescrevo. Confira de quem é esta loja; trocar o domínio de uma loja é decisão do programador, nunca deste comando.`;

async function passoDominio(pedido, d) {
  const { slug } = pedido;
  const e = await d.estado.ler(slug);
  if (e?.passos?.ficha?.veredito !== SIM) {
    return resultado(
      NAO,
      "rode ficha --aplicar até dar SIM antes do dominio. Nada foi lido.",
    );
  }
  const pre = await projetoPronto(d, slug, "dominio");
  if (pre.falta) return resultado(NAO, pre.falta);
  const naoCabe = slugQueNaoCabe(slug);
  if (naoCabe) return resultado(NAO, naoCabe);
  const esperado = dominioDaLoja(slug);
  const { gestao } = contexto(pedido, d);
  const fechar = (r) =>
    fecharPasso(d, slug, "dominio", r, REPETIR_O_DOMINIO(slug));

  const antes = await lerDominio(gestao, pre.ref, "antes de gravar");
  if (antes.r) {
    return await fechar(
      resultado(antes.r.veredito, `${antes.r.mensagem} Nada foi gravado.`),
    );
  }
  if (antes.l.dominio_publico === esperado) {
    return await fechar(
      resultado(
        SIM,
        `a ficha já declara o domínio ${esperado}; nada foi gravado.`,
      ),
    );
  }
  if (antes.l.dominio_publico !== null) {
    return await fechar(
      resultado(NAO, outroDominio(antes.l.dominio_publico, esperado)),
    );
  }

  d.saida.out(
    `dominio: a ficha está com o domínio vazio. Plano: UM UPDATE que só grava ${esperado} se continuar vazio, e a releitura.`,
  );
  try {
    await gestao.consultarBanco(pre.ref, sqlDoDominio(slug));
  } catch (erro) {
    return await fechar(resultadoDoErroDoDominio(erro, slug));
  }
  const depois = await lerDominio(gestao, pre.ref, "depois do UPDATE");
  if (depois.r) {
    // o UPDATE respondeu sem erro: só a releitura diz o que ficou, e ela
    // não veio (ou veio estranha): nunca SIM, nunca NÃO definitivo
    return await fechar(
      resultado(
        INCERTO,
        `o UPDATE respondeu sem erro, mas ${depois.r.mensagem} Sem a releitura não digo SIM. ${REPETIR_O_DOMINIO(slug)}`,
      ),
    );
  }
  const agora = depois.l.dominio_publico;
  if (agora === esperado) {
    return await fechar(
      resultado(
        SIM,
        `a ficha agora declara o domínio ${esperado} (conferido por releitura): o porteiro abre a vitrine nesse endereço.`,
      ),
    );
  }
  if (agora !== null) {
    // alguém gravou outro valor entre a leitura e o UPDATE: a guarda não
    // deixou sobrescrever
    return await fechar(resultado(NAO, outroDominio(agora, esperado)));
  }
  return await fechar(
    resultado(
      INCERTO,
      `o UPDATE respondeu sem erro, mas a releitura ainda acha o domínio vazio. ${REPETIR_O_DOMINIO(slug)}`,
    ),
  );
}

// ─── segredos ───────────────────────────────────────────────────────────────

const RE_LINHA_DE_DESTAQUE_DO_B1 =
  /^(FALHOU|RECUSADO|ESTADO DESCONHECIDO|ATENÇÃO|conferência:)/;

/** O B1 (segredos-da-loja.mjs) com o cliente OAuth desta rodada: o token
 * nunca vem do ambiente. Ele relê antes de gravar, nunca substitui e confere
 * por releitura; o veredito dele é repassado (INCERTO nunca vira SIM). */
async function passoSegredos(pedido, d) {
  const { slug } = pedido;
  const e = await d.estado.ler(slug);
  if (e?.passos?.banco?.veredito !== SIM) {
    return resultado(
      NAO,
      "rode banco --aplicar até dar SIM antes dos segredos (o Vault e a store_config moram no banco da loja). Nada foi lido.",
    );
  }
  const pre = await projetoPronto(d, slug, "segredos");
  if (pre.falta) return resultado(NAO, pre.falta);
  const { gestao } = contexto(pedido, d);
  const repetir =
    "Rode segredos de novo: o segredos-da-loja relê antes e nunca substitui o que já existe.";
  let r;
  try {
    r = await instalarSegredos({
      cliente: gestao,
      ref: pre.ref,
      aplicar: true,
    });
  } catch (erro) {
    return await fecharPasso(
      d,
      slug,
      "segredos",
      resultado(
        INCERTO,
        `o segredos-da-loja parou no meio (${porque(erro)}): uma escrita pode ter acontecido.`,
      ),
      repetir,
    );
  }
  const linhas = Array.isArray(r?.linhas) ? r.linhas.map(String) : [];
  for (const l of linhas) d.saida.out(l);
  const veredito = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
  const destaque = linhas.filter(
    (l) => RE_LINHA_DE_DESTAQUE_DO_B1.test(l) || l.includes("BLOQUEADO"),
  );
  const mensagem =
    destaque.length > 0
      ? destaque.join(" ")
      : "o segredos-da-loja não explicou o veredito.";
  return await fecharPasso(
    d,
    slug,
    "segredos",
    resultado(veredito, semMandarTirarOAplicar(mensagem, slug)),
    repetir,
  );
}

// ─── functions ──────────────────────────────────────────────────────────────

/** Veredito do functions-da-loja (B2) → o nosso, com o código de saída que
 * ele tem de ter junto (qualquer desencontro = INCERTO). */
const VEREDITO_DO_B2 = new Map([
  ["SIM", [SIM, 0]],
  ["NAO", [NAO, 1]],
  ["INCERTO", [INCERTO, 3]],
]);

/** O resultado do B2 → { veredito, corpo, antes, erros }. */
function lidoDoB2(r) {
  const par = VEREDITO_DO_B2.get(r?.veredito);
  const saida = Array.isArray(r?.saida) ? r.saida.map(String) : [];
  const erros = Array.isArray(r?.erros) ? r.erros.map(String) : [];
  const m = RE_LINHA_DO_VEREDITO.exec(saida.at(-1) ?? "");
  const veredito = par && m && par[1] === r.codigo ? par[0] : INCERTO;
  return {
    veredito,
    corpo: m
      ? m[1]
      : "o functions-da-loja respondeu fora do formato: não dá para afirmar o que aconteceu.",
    antes: m ? saida.slice(0, -1) : saida,
    erros,
  };
}

/** O download do código no ar com a autorização da ORG desta rodada (lote
 * 573): o baixador tenta primeiro com o access token da org central (o
 * mesmo do resto do nova-loja) e só depois com o login do CLI de quem roda.
 * Sem baixador (teste que não o deu), continua sem. */
const comAcessoDaOrg = (baixar, token) =>
  typeof baixar === "function"
    ? (ref, nome) => baixar(ref, nome, { token })
    : baixar;

/** Por que o download do código no ar costuma falhar, e o que fazer. Só
 * quando o B2 disse que um download FALHOU (não quando não há baixador). */
const RE_DOWNLOAD_FALHOU = /o download falhou/;
function semDownload(ref) {
  return `O código no ar não foi baixado nem pelo acesso da org central nem pelo login do CLI do Supabase deste PC. Causa provável: o CLI supabase ausente do PATH, ou nenhuma das duas autorizações enxerga a organização do projeto ${ref}. O que fazer, na mesma janela: supabase --version tem de responder; supabase projects list tem de mostrar ${ref} (se não mostrar, supabase login com uma conta da organização). Enquanto isso, functions --aplicar republica todas (a versão que sobe prova o código) e o item functions do conferir fica INCERTO.`;
}

/** O B2 com o cliente OAuth desta rodada: só o commit aprovado (HEAD == topo
 * do ramo da release) publica, uma por vez, conferindo cada uma. A recusa
 * dele (HEAD fora do topo, loja fora do cadastro, fontes divergentes) é
 * repassada como veio. */
async function passoFunctions(pedido, d) {
  const { slug } = pedido;
  const pre = await projetoPronto(d, slug, "functions");
  if (pre.falta) return resultado(NAO, pre.falta);
  const { gestao, token } = contexto(pedido, d);
  const repetir =
    "Rode functions de novo: as que já estão no ar com o verify_jwt certo e o código do commit são puladas.";
  let r;
  try {
    r = await executarFunctions(
      ["--projeto", pre.ref, "--canal", slug, "--aplicar"],
      {
        git: d.git,
        cliente: gestao,
        esperar: d.dormir,
        baixarFuncao: comAcessoDaOrg(d.baixarFuncao, token),
      },
    );
  } catch (erro) {
    return await fecharPasso(
      d,
      slug,
      "functions",
      resultado(
        INCERTO,
        `o functions-da-loja parou no meio (${porque(erro)}): uma publicação pode ter acontecido. Rode conferir --aplicar (só leitura) antes de repetir.`,
      ),
      repetir,
    );
  }
  const l = lidoDoB2(r);
  for (const x of [...l.antes, ...l.erros]) d.saida.out(x);
  if ([...l.antes, ...l.erros].some((x) => RE_DOWNLOAD_FALHOU.test(x)))
    d.saida.out(semDownload(pre.ref));
  const mensagem =
    l.erros.length > 0 ? `${l.corpo} (${l.erros.join("; ")})` : l.corpo;
  return await fecharPasso(
    d,
    slug,
    "functions",
    resultado(l.veredito, semMandarTirarOAplicar(mensagem, slug)),
    repetir,
  );
}

// ─── login ──────────────────────────────────────────────────────────────────

const RE_LINHA_DE_DESTAQUE_DO_B4 =
  /^(FALTA|FALHOU|NÃO MEDIDO|estado|não consegui|a escrita respondeu|o que fazer)/;

/** O que o B4 (login-da-loja-nova.mjs) disse que importa: as faltas, as
 * falhas e o que fazer; sem elas, a última linha (o veredito dele). */
function resumoDoB4(linhas) {
  const destaque = linhas.filter((l) => RE_LINHA_DE_DESTAQUE_DO_B4.test(l));
  return (destaque.length > 0 ? destaque : linhas.slice(-1)).join(" ");
}

/** O B4 com o cliente OAuth desta rodada, no domínio <slug>.vercel.app:
 * endereços do login e o gancho de e-mail preparado DESLIGADO. */
async function passoLogin(pedido, d) {
  const { slug } = pedido;
  const pre = await projetoPronto(d, slug, "login");
  if (pre.falta) return resultado(NAO, pre.falta);
  const { gestao } = contexto(pedido, d);
  const repetir =
    "Rode conferir --aplicar (só leitura) e veja o item login antes de repetir.";
  let r;
  try {
    r = await configurarLoginNovo({
      cliente: gestao,
      ref: pre.ref,
      dominio: dominioDaLoja(slug),
      aplicar: true,
    });
  } catch (erro) {
    return await fecharPasso(
      d,
      slug,
      "login",
      resultado(
        INCERTO,
        `o login-da-loja-nova parou no meio (${porque(erro)}): uma escrita pode ter acontecido.`,
      ),
      repetir,
    );
  }
  const linhas = (Array.isArray(r?.linhas) ? r.linhas : []).map((l) =>
    semMandarTirarOAplicar(l, slug),
  );
  for (const l of linhas) d.saida.out(l);
  const veredito = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
  return await fecharPasso(
    d,
    slug,
    "login",
    resultado(veredito, resumoDoB4(linhas)),
    repetir,
  );
}

// ─── ligar-email ────────────────────────────────────────────────────────────

/** Por que o ligar-email nunca roda numa loja de nome protegido ou legado (o
 * ref é conferido de novo pela guarda A8 e pelo próprio ativarGanchoNovo). */
const recusaDoLigarEmail = (slug) =>
  `a loja ${slug} é uma das que já vendem (IKCOUS e Savy) ou um alvo legado de teste: o ligar-email só roda em loja aberta pelo nova-loja. Nas que já vendem o gancho é do workflow ativar-email-do-login.yml. Nada foi feito.`;

/** O ativarGanchoNovo com o cliente OAuth desta rodada. Ele relê antes (nada
 * muda se faltar pré-condição), grava só o que está fora do alvo e relê
 * depois; o veredito dele é repassado (INCERTO nunca vira SIM). Repetir é
 * seguro: com tudo no lugar não grava nada. */
async function passoLigarEmail(pedido, d) {
  const { slug } = pedido;
  const pre = await projetoPronto(d, slug, "ligar-email");
  if (pre.falta) return resultado(NAO, pre.falta);
  const { gestao } = contexto(pedido, d);
  const cadastro = d.lojasBrutas();
  const repetir =
    "Rode ligar-email de novo: ele relê antes e só grava o que ainda não está certo.";
  let r;
  try {
    r = await ativarGanchoNovo({
      cliente: gestao,
      ref: pre.ref,
      aplicar: true,
      cadastro,
    });
  } catch (erro) {
    return await fecharPasso(
      d,
      slug,
      "ligar-email",
      resultado(
        INCERTO,
        `o login-da-loja-nova parou no meio (${porque(erro)}): o gancho pode ter sido ligado. Rode conferir --aplicar (só leitura) e veja o item e-mail de confirmação.`,
      ),
      repetir,
    );
  }
  const linhas = (Array.isArray(r?.linhas) ? r.linhas : []).map((l) =>
    semMandarTirarOAplicar(l, slug),
  );
  for (const l of linhas) d.saida.out(l);
  const veredito = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
  return await fecharPasso(
    d,
    slug,
    "ligar-email",
    resultado(veredito, resumoDoB4(linhas)),
    repetir,
  );
}

// ─── criar-dona ─────────────────────────────────────────────────────────────

/** A tela do dono: o ÚNICO lugar onde a senha provisória aparece. É o stderr
 * de um terminal interativo (stdin e stderr em terminal): com `2>`, `|` ou
 * entrada redirecionada o passo para antes de criar. O stdout (`d.saida.out`,
 * que se captura com facilidade) nunca leva a senha. */
export function telaDoDonoReal() {
  return {
    get interativa() {
      return process.stdin.isTTY === true && process.stderr.isTTY === true;
    },
    escrever: (texto) => {
      process.stderr.write(texto);
    },
  };
}

const NAO_REPETIR_A_DONA =
  "Não repita criar-dona se a conta já foi criada: ele recusa (a conta existe) e nada é alterado. Siga para primeira-admin.";

async function passoCriarDona(pedido, d) {
  const { slug } = pedido;
  const { gestao } = contexto(pedido, d);
  const pre = await preDoDono(
    d,
    slug,
    "",
    "criar-dona",
    lerOBancoDoPasso(gestao),
  );
  if (pre.r) return pre.r;
  const jaCriadaAntes =
    (await d.estado.ler(slug))?.passos?.["criar-dona"]?.veredito === SIM;
  const r = await criarDona({
    gestao,
    ref: pre.ref,
    slug,
    endereco: `https://${dominioDaLoja(slug)}`,
    lerEntrada: (pergunta) => d.lerEntrada(pergunta),
    fetch: d.fetch,
    aleatorio: d.aleatorio,
    gerarSenha: d.gerarSenha,
    tela: d.telaDoDono,
    mascarar: mascararEmail,
    jaCriadaAntes,
  });
  const veredito = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
  const final = resultado(veredito, String(r?.mensagem ?? ""));
  // recusa sem efeito (conta existente, e-mails diferentes, chave ilegível...)
  // nunca mexe no estado: um SIM de antes não pode virar NÃO
  if (r?.mudou !== true) return final;
  return await fecharPasso(d, slug, "criar-dona", final, NAO_REPETIR_A_DONA);
}

// ─── redefinir-dona ─────────────────────────────────────────────────────────

const REPETIR_REDEFINIR_A_DONA =
  "Repetir redefinir-dona é seguro: gera uma nova senha provisória e sobrescreve a anterior, sem apagar a conta.";

async function passoRedefinirDona(pedido, d) {
  const { slug } = pedido;
  // 1. checagem local sem rede (criar-projeto, protegidas/legadas)
  const preLocal = await preDoDono(d, slug, "", "redefinir-dona", null);
  if (preLocal.r) return preLocal.r;
  // 2. terminal interativo ANTES de qualquer acesso ao cofre/OAuth/rede
  if (
    d.telaDoDono === null ||
    typeof d.telaDoDono !== "object" ||
    d.telaDoDono.interativa !== true ||
    typeof d.telaDoDono.escrever !== "function"
  ) {
    return resultado(
      NAO,
      "redefinir-dona só roda num terminal interativo, sem redirecionar a saída (nada de `2>`, `>` nem `|` do outro lado): a nova senha provisória aparece uma vez só, só na tela, e não pode cair em arquivo nem em log. Nada foi feito.",
    );
  }
  const { gestao } = contexto(pedido, d);
  const pre = preLocal.nota
    ? await preDoDono(d, slug, "", "redefinir-dona", lerOBancoDoPasso(gestao))
    : preLocal;
  if (pre.r) return pre.r;
  const r = await redefinirDona({
    gestao,
    ref: pre.ref,
    slug,
    endereco: `https://${dominioNoCadastro(d, slug, pre.ref)}`,
    lerEntrada: (pergunta) => d.lerEntrada(pergunta),
    fetch: d.fetch,
    aleatorio: d.aleatorio,
    gerarSenha: d.gerarSenha,
    tela: d.telaDoDono,
    mascarar: mascararEmail,
  });
  const veredito = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
  const final = resultado(veredito, String(r?.mensagem ?? ""));
  // recusa sem efeito (e-mails divergentes, conta inexistente/banida/não-dona,
  // chave ilegível, HTTP 4xx) nunca mexe no estado: um SIM anterior fica
  if (r?.mudou !== true) return final;
  return await fecharPasso(
    d,
    slug,
    "redefinir-dona",
    final,
    REPETIR_REDEFINIR_A_DONA,
  );
}

// ─── primeira-admin ─────────────────────────────────────────────────────────

/** O código de saída do primeira-admin.mjs (B3) → veredito. */
const VEREDITO_DO_B3 = new Map([
  [0, SIM],
  [1, NAO],
  [2, INCERTO],
]);
const RE_LINHA_DO_VEREDITO = /^VEREDITO: (?:SIM|NÃO|INCERTO) — ([\s\S]*)$/;

/** Defesa na fronteira do comando: o B3 já não imprime o e-mail; se alguma
 * linha o trouxer (qualquer caixa), ela não sai daqui. */
function semOEmail(linhas, email) {
  const alvo = typeof email === "string" ? email.trim().toLowerCase() : "";
  return linhas.map((l) =>
    alvo !== "" && String(l).toLowerCase().includes(alvo)
      ? "(linha omitida: continha o e-mail)"
      : String(l),
  );
}

async function passoPrimeiraAdmin(pedido, d) {
  const { slug } = pedido;
  const e = await d.estado.ler(slug);
  if (e?.passos?.banco?.veredito !== SIM) {
    return resultado(
      NAO,
      "rode banco --aplicar até dar SIM antes da primeira-admin (a conta dela mora no banco da loja). Nada foi lido.",
    );
  }
  const pre = await projetoPronto(d, slug, "primeira-admin");
  if (pre.falta) return resultado(NAO, pre.falta);
  const { token } = contexto(pedido, d);
  // o e-mail só existe nesta variável e no SQL que o B3 manda ao banco
  let email = "";
  const r = await executarPrimeiraAdmin(
    ["--projeto", pre.ref, "--loja", slug, "--aplicar"],
    {
      lerEntrada: async () => {
        const t = await d.lerEntrada(
          "Digite o e-mail da administradora (o mesmo com que ela se cadastrou NA LOJA) e tecle Enter: ",
        );
        email = typeof t === "string" ? t : "";
        return t;
      },
      obterToken: () => token(),
      fetch: d.fetch,
    },
  );
  const saida = semOEmail(Array.isArray(r?.saida) ? r.saida : [], email);
  const erros = semOEmail(Array.isArray(r?.erros) ? r.erros : [], email);
  email = "";
  const final = saida.at(-1) ?? "";
  const m = RE_LINHA_DO_VEREDITO.exec(final);
  const lido = VEREDITO_DO_B3.get(r?.codigo);
  const veredito = m && lido ? lido : INCERTO;
  const corpo = m
    ? m[1]
    : "o primeira-admin respondeu fora do formato: não dá para afirmar o que aconteceu. Rode de novo (é seguro: a mesma pessoa já admin dá SIM sem gravar).";
  for (const l of saida.slice(0, -1))
    d.saida.out(semMandarTirarOAplicar(l, slug));
  // o B3 avulso manda "rodar SEM --aplicar" para ler o estado; aqui quem lê
  // sem gravar é o conferir
  const mensagem = semMandarTirarOAplicar(
    erros.length > 0 ? `${corpo} (${erros.join("; ")})` : corpo,
    slug,
  );
  try {
    await registrar(d, slug, "primeira-admin", { veredito });
  } catch (erro) {
    if (erro?.codigo !== "ESTADO_NAO_GRAVOU") throw erro;
    // o banco pode ter gravado: SIM sem o estado não é SIM
    return resultado(
      veredito === SIM ? INCERTO : veredito,
      `${mensagem}. ${erro.message} Rode primeira-admin de novo: é seguro (a mesma pessoa já admin dá SIM sem gravar).`,
    );
  }
  return resultado(veredito, mensagem);
}

// ─── conferir ───────────────────────────────────────────────────────────────

/** Só leitura: quantas pessoas são admin em QUALQUER das duas fontes do cargo
 * (a mesma união do primeira-admin.mjs) e quantas são admin nas DUAS. Nenhum
 * id, nenhum e-mail. */
export const SQL_ADMINS =
  "SELECT (SELECT count(*) FROM (SELECT p.id FROM public.profiles p WHERE p.role = 'admin' UNION SELECT u.id FROM auth.users u WHERE u.raw_app_meta_data ->> 'role' = 'admin') a)::int AS admins, (SELECT count(*) FROM auth.users u JOIN public.profiles p ON p.id = u.id WHERE p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin')::int AS nas_duas;";

// ─── definir-dono: o SQL ────────────────────────────────────────────────────

/** Só leitura: a tabela do dono existe (migration 20261383000000)? */
export const SQL_DONO_EXISTE =
  "SELECT to_regclass('public.dono_da_loja') IS NOT NULL AS tabela;";

/** Só leitura, uma linha, nenhum id nem e-mail. `admins` = admin em QUALQUER
 * das duas fontes do cargo (a união do primeira-admin.mjs); `nas_duas` =
 * admin nas DUAS (o que is_admin_atual() e definir_cargo() exigem);
 * `dono_admin` = o critério da consulta 88c: o dono existe em auth.users e é
 * admin em profiles.role e em auth.users (role); `bloqueada` = alguma admin
 * nas duas fontes está banida (banned_until no futuro) ou apagada
 * (deleted_at) no Auth: só o decidirDono a usa (IKT06, antes de gravar); o
 * conferir não a lê, e a saída dele não muda. */
export const SQL_DONO = `WITH admins AS MATERIALIZED (
  SELECT p.id FROM public.profiles p WHERE p.role = 'admin'
  UNION
  SELECT u.id FROM auth.users u WHERE u.raw_app_meta_data ->> 'role' = 'admin'
), nas_duas AS MATERIALIZED (
  SELECT u.id, u.email_confirmed_at IS NOT NULL AS confirmada,
         COALESCE(u.banned_until > now(), false) OR u.deleted_at IS NOT NULL AS bloqueada
    FROM auth.users u JOIN public.profiles p ON p.id = u.id
   WHERE p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
)
SELECT (SELECT count(*) FROM admins)::int AS admins,
       (SELECT count(*) FROM nas_duas)::int AS nas_duas,
       COALESCE((SELECT bool_and(n.confirmada) FROM nas_duas n), false) AS confirmada,
       (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
       EXISTS (SELECT 1 FROM public.dono_da_loja d JOIN nas_duas n ON n.id = d.user_id) AS dono_admin,
       COALESCE((SELECT bool_or(n.bloqueada) FROM nas_duas n), false) AS bloqueada;`;

/**
 * A escrita: UMA requisição, sem `parameters` e SEM dado de entrada (a dona
 * é o id que o próprio banco acha; nada de e-mail). O DO repete TODAS as
 * guardas da leitura (a leitura explica; a guarda que vale é a de dentro):
 *  - READ COMMITTED + pg_advisory_xact_lock (a MESMA chave do primeira-admin,
 *    para nenhuma promoção correr junto, e a do definir-dono) + LOCK TABLE
 *    dono_da_loja (nem um INSERT/DELETE à mão corre junto); lock_timeout faz a
 *    espera virar erro com SQLSTATE (55P03, nada gravado) antes do prazo do
 *    pg-meta, que viraria INCERTO;
 *  - SET LOCAL ROLE postgres: dono_da_loja não tem gatilho e nenhuma trava
 *    dela lê o GUC role (conferido em 20261383000000 e 20261440000000), mas a
 *    tabela só é escrita pelo dono dela (postgres, "Ninguem de aplicacao
 *    escreve"): o papel fica preso nele, seja qual for o da sessão da API;
 *  - a admin única é travada (FOR SHARE OF p) até o COMMIT, e a conferência
 *    depois do INSERT é o critério da 88c (1 linha, em auth.users, admin nas
 *    duas fontes). O resultado (sem id) volta por um GUC de sessão gravado
 *    DENTRO da transação: só existe se ela comitou.
 * Cada recusa tem SQLSTATE próprio (classe IK, IKD01..IKD07), e a admin
 * única banida ou apagada no Auth do Supabase é IKT06 (a MESMA guarda e o
 * MESMO código do trocar-dono, decisão do sócio 26/11 ~15h; só na
 * transação e na leitura SQL_DONO, coluna `bloqueada`).
 */
export const SQL_DEFINIR_DONO = `BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '10s';
DO $definir_dono$
DECLARE
  v_donos integer;
  v_admins integer;
  v_id uuid;
  v_confirmada boolean;
  v_linhas integer := 0;
BEGIN
  PERFORM set_config('ikcous.definir_dono_resultado', '', false);
  PERFORM pg_advisory_xact_lock(hashtext('ikcous.primeira_admin'));
  PERFORM pg_advisory_xact_lock(hashtext('ikcous.definir_dono'));
  LOCK TABLE public.dono_da_loja IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*) INTO v_donos FROM public.dono_da_loja;
  SELECT count(*) INTO v_admins
    FROM (SELECT p.id FROM public.profiles p WHERE p.role = 'admin'
          UNION
          SELECT u.id FROM auth.users u WHERE u.raw_app_meta_data ->> 'role' = 'admin') a;
  IF v_donos > 0 THEN
    IF EXISTS (SELECT 1 FROM public.dono_da_loja d
                 JOIN auth.users u ON u.id = d.user_id
                 JOIN public.profiles p ON p.id = d.user_id
                WHERE p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin') THEN
      PERFORM set_config('ikcous.definir_dono_resultado',
        json_build_object('acao', 'ja_era_dona', 'donos', v_donos, 'linhas', 0, 'admins', v_admins)::text, false);
      RETURN;
    END IF;
    IF v_admins = 0 THEN
      RAISE EXCEPTION 'definir-dono: o dono nao e mais admin' USING ERRCODE = 'IKD02';
    END IF;
    RAISE EXCEPTION 'definir-dono: a loja ja tem outro dono' USING ERRCODE = 'IKD01';
  END IF;
  IF v_admins = 0 THEN
    RAISE EXCEPTION 'definir-dono: a loja nao tem admin' USING ERRCODE = 'IKD03';
  END IF;
  IF v_admins > 1 THEN
    RAISE EXCEPTION 'definir-dono: mais de uma admin' USING ERRCODE = 'IKD04';
  END IF;
  SELECT u.id, u.email_confirmed_at IS NOT NULL INTO v_id, v_confirmada
    FROM auth.users u JOIN public.profiles p ON p.id = u.id
   WHERE p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
     FOR SHARE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'definir-dono: as fontes do cargo discordam' USING ERRCODE = 'IKD05';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u
              WHERE u.id = v_id AND (u.banned_until > now() OR u.deleted_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'definir-dono: a conta esta banida ou apagada' USING ERRCODE = 'IKT06';
  END IF;
  IF NOT v_confirmada THEN
    RAISE EXCEPTION 'definir-dono: e-mail nao confirmado' USING ERRCODE = 'IKD06';
  END IF;

  INSERT INTO public.dono_da_loja (user_id) VALUES (v_id);
  GET DIAGNOSTICS v_linhas = ROW_COUNT;

  IF v_linhas <> 1 OR (SELECT count(*) FROM public.dono_da_loja) <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.dono_da_loja d
      JOIN auth.users u ON u.id = d.user_id
      JOIN public.profiles p ON p.id = d.user_id
     WHERE d.user_id = v_id AND p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
  ) THEN
    RAISE EXCEPTION 'definir-dono: conferencia da 88c falhou' USING ERRCODE = 'IKD07';
  END IF;
  PERFORM set_config('ikcous.definir_dono_resultado',
    json_build_object('acao', 'gravada', 'donos', 1, 'linhas', v_linhas, 'admins', v_admins)::text, false);
END
$definir_dono$;
COMMIT;
SELECT current_setting('ikcous.definir_dono_resultado', true) AS resultado;`;

// ─── definir-dono: a regra (decisão do sócio, 26/11 tarde) ──────────────────

/** IKT06 (decisão do sócio, 26/11 ~15h): no trocar-dono e no definir-dono. */
const RECUSA_DA_CONTA_BLOQUEADA =
  "conta bloqueada ou apagada no Supabase: desbloqueie ou escolha outra pessoa";

const TROCAR_E_DA_DONA =
  "trocar de dona é pedido por escrito da assinante do contrato (docs/runbooks/ligar-loja-nova.md, Trocar a dona): depois do procedimento, rode trocar-dono --aplicar (pede a dupla confirmação); este comando não troca nem apaga ninguém";

/** Cada recusa de dentro da transação (SQLSTATE IKD..) e a mesma, lida antes. */
const RECUSAS_DO_DONO = Object.freeze({
  IKD01: `a loja já tem dono cadastrado e ele não é a administradora de hoje: ${TROCAR_E_DA_DONA}`,
  IKD02: `o dono cadastrado não é mais administrador nas duas fontes do cargo (e a loja não tem administradora): ${TROCAR_E_DA_DONA}`,
  IKD03:
    "a loja não tem administradora: rode primeira-admin --aplicar antes (a dona é a primeira administradora)",
  IKD04:
    "a loja tem 2 ou mais administradoras: não escolho quem vira dona. Cadastrar o dono nesse caso é decisão do dono do produto",
  IKD05:
    "as duas fontes do cargo discordam (admin em uma e não na outra): decisão do dono do produto, não se mexe aqui",
  IKD06:
    "a administradora ainda não confirmou o e-mail: peça que abra o link de confirmação e entre na loja uma vez; depois rode de novo",
  IKD07:
    "a conferência pelo critério da 88c (1 dono, em auth.users, admin nas duas fontes) não fechou dentro da transação",
  IKT06: RECUSA_DA_CONTA_BLOQUEADA,
});

const COLUNAS_DO_DONO = "admins,bloqueada,confirmada,dono_admin,donos,nas_duas";

/** A linha de SQL_DONO, ou null se veio fora do formato. */
function linhaDoDono(linhas) {
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    l === null ||
    typeof l !== "object" ||
    Array.isArray(l) ||
    Object.keys(l).sort().join(",") !== COLUNAS_DO_DONO ||
    !inteiro(l.admins) ||
    !inteiro(l.nas_duas) ||
    !inteiro(l.donos) ||
    typeof l.confirmada !== "boolean" ||
    typeof l.dono_admin !== "boolean" ||
    typeof l.bloqueada !== "boolean"
  ) {
    return null;
  }
  return l;
}

/**
 * Pura: a linha de SQL_DONO → { veredito, mensagem, gravar }. A MESMA ordem
 * de guardas do DO de SQL_DEFINIR_DONO. Só `gravar: true` leva à escrita.
 */
export function decidirDono(linhas) {
  const l = linhaDoDono(linhas);
  const nao = (codigo) => ({
    veredito: NAO,
    mensagem: `${Reflect.get(RECUSAS_DO_DONO, codigo)}. Nada foi gravado.`,
    gravar: false,
  });
  if (!l) {
    return {
      veredito: INCERTO,
      mensagem:
        "a leitura do dono e das administradoras voltou fora do formato; nada foi gravado.",
      gravar: false,
    };
  }
  if (l.donos > 1) {
    return {
      veredito: NAO,
      mensagem: `dono_da_loja tem ${l.donos} linhas (fora do desenho: a tabela aceita uma). Nada foi gravado; avise o programador.`,
      gravar: false,
    };
  }
  if (l.donos === 1) {
    if (l.dono_admin) {
      return {
        veredito: SIM,
        mensagem:
          l.admins === 1
            ? "a administradora única já é a dona (critério da 88c: 1 dono, admin nas duas fontes); nada foi gravado."
            : `o dono cadastrado é admin nas duas fontes (critério da 88c), e a loja tem ${l.admins} administradoras; nada foi gravado.`,
        gravar: false,
      };
    }
    return nao(l.admins === 0 ? "IKD02" : "IKD01");
  }
  if (l.admins === 0) return nao("IKD03");
  if (l.admins > 1) {
    return {
      ...nao("IKD04"),
      mensagem: `a loja tem ${l.admins} administradoras: não escolho quem vira dona. Cadastrar o dono nesse caso é decisão do dono do produto. Nada foi gravado.`,
    };
  }
  if (l.nas_duas !== 1) return nao("IKD05");
  // a mesma ordem do DO: IKT06 depois de IKD05 e antes de IKD06
  if (l.bloqueada) return nao("IKT06");
  if (!l.confirmada) return nao("IKD06");
  return {
    veredito: SIM,
    mensagem:
      "sem dono, e uma administradora só (nas duas fontes do cargo, e-mail confirmado)",
    gravar: true,
  };
}

/** Lê (só leitura) se a tabela existe e, se existe, a linha de SQL_DONO. */
async function lerDono(cliente, ref) {
  const t = await cliente.consultarBanco(ref, SQL_DONO_EXISTE, {
    somenteLeitura: true,
  });
  const tabela =
    Array.isArray(t) && t.length === 1 && typeof t[0]?.tabela === "boolean"
      ? t[0].tabela
      : null;
  if (tabela === null) return { tabela: null };
  if (!tabela) return { tabela: false };
  const linhas = await cliente.consultarBanco(ref, SQL_DONO, {
    somenteLeitura: true,
  });
  return { tabela: true, linhas };
}

const SEM_A_TABELA_DO_DONO =
  "public.dono_da_loja não existe neste banco: a migration 20261383000000_so_o_dono_da_loja_define_cargo estava na fila do banco? Nada foi gravado.";

/** A linha final da escrita → "gravada" | "ja_era_dona" | null (null =
 * qualquer coisa fora do exato: INCERTO). */
function resultadoDoDono(linhas) {
  if (!Array.isArray(linhas) || linhas.length !== 1) return null;
  const l = linhas[0];
  if (l === null || typeof l !== "object" || Array.isArray(l)) return null;
  if (Object.keys(l).join(",") !== "resultado") return null;
  if (typeof l.resultado !== "string" || l.resultado === "") return null;
  let r;
  try {
    r = JSON.parse(l.resultado);
  } catch {
    return null;
  }
  if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
  if (Object.keys(r).sort().join(",") !== "acao,admins,donos,linhas")
    return null;
  if (r.donos !== 1 || !inteiro(r.admins)) return null;
  if (r.acao === "gravada" && r.linhas === 1 && r.admins === 1)
    return "gravada";
  if (r.acao === "ja_era_dona" && r.linhas === 0) return "ja_era_dona";
  return null;
}

const REPETIR_O_DONO =
  "Repetir definir-dono --aplicar é seguro: ele lê antes, e a dona já cadastrada dá SIM sem gravar.";

/** O erro da escrita → resultado. Só um erro do PRÓPRIO Postgres (SQLSTATE
 * no corpo) prova que o COMMIT não rodou; o resto é INCERTO. */
function resultadoDoErroDoDono(e) {
  const sqlstate =
    e instanceof ErroDaGestao && e.codigo === "HTTP" ? e.sqlstate : undefined;
  if (typeof sqlstate !== "string") {
    return resultado(
      INCERTO,
      `a resposta não diz se a transação comitou (${porque(e)}). ${REPETIR_O_DONO}`,
    );
  }
  if (Object.hasOwn(RECUSAS_DO_DONO, sqlstate)) {
    return resultado(
      NAO,
      `${Reflect.get(RECUSAS_DO_DONO, sqlstate)} (o banco recusou por dentro da transação, SQLSTATE ${sqlstate}: nada foi gravado).`,
    );
  }
  if (sqlstate === "55P03") {
    return resultado(
      NAO,
      "outro comando segurava a trava do cargo da loja há mais de 10 s (SQLSTATE 55P03); nada foi gravado. Espere e rode de novo.",
    );
  }
  if (sqlstate === "42501") {
    return resultado(
      NAO,
      "o banco recusou a transação por permissão (SQLSTATE 42501): provavelmente o SET LOCAL ROLE postgres não valeu por esta API (prova P5 da T1). Nada foi gravado; não improvise outro caminho, volte a decisão ao programador.",
    );
  }
  return resultado(
    NAO,
    `o banco recusou a transação (SQLSTATE ${sqlstate}); nada foi gravado.`,
  );
}

/** Por que esta loja nunca recebe o definir-dono (null = pode). LANÇA
 * ErroDoComando se lojas.json não deixa conferir. */
function porQueEProtegida(d, slug, ref, passo = "definir-dono") {
  const recusa = (qual) =>
    `${qual}: o ${passo} nunca roda nas lojas que já vendem (IKCOUS e Savy); o dono delas é cadastrado pelo dono do produto (docs/runbooks/definir-o-dono-da-loja.md). Nada foi feito.`;
  if (LOJAS_PROTEGIDAS.includes(slug)) return recusa(`a loja ${slug}`);
  if (LOJAS_LEGADAS.includes(slug)) return recusaDoLegado(slug, passo);
  if (REFS_PROTEGIDOS.includes(ref))
    return recusa(`o projeto ${ref} é de uma loja que já vende`);
  let lojas;
  try {
    lojas = d.lojasBrutas()?.lojas;
  } catch {
    lojas = undefined;
  }
  const legivel =
    lojas !== null &&
    typeof lojas === "object" &&
    LOJAS_PROTEGIDAS.every(
      (n) => Object.hasOwn(lojas, n) && RE_REF.test(String(lojas[n]?.ref)),
    );
  if (!legivel) {
    throw new ErroDoComando(
      "não consegui ler scripts/frota/lojas.json (com a IKCOUS e a Savy) para conferir que esta loja não é uma delas; nada foi feito.",
      { codigo: ESTADO_DESCONHECIDO },
    );
  }
  // o próprio nome cadastrado como alvo legado (a entrada dele é pulada abaixo)
  if (
    Object.hasOwn(lojas, slug) &&
    Reflect.get(lojas, slug)?.classe === "legado"
  )
    return recusaDoLegado(slug, passo);
  // toda loja que já está no cadastro com OUTRO nome é loja que já existia
  for (const [nome, l] of Object.entries(lojas)) {
    if (nome === slug) continue;
    if (ref === l?.ref || ref === l?.refDasFunctions) {
      return recusa(`o projeto ${ref} é o da loja ${textoSeguro(nome, 40)}`);
    }
  }
  return null;
}

/** O que o ensaio (sem --aplicar, sem rede) diz quando o banco SIM do
 * caderninho falta e a prova virá do próprio banco. */
const NOTA_DA_PROVA_DO_BANCO =
  "O estado local não tem banco SIM, mas a loja já está no cadastro da frota com este mesmo projeto: com --aplicar, a prova de que o banco está instalado (marca de instalação concluída e registro de migrations não vazio) seria lida do banco, só leitura.";

/** O caderninho (estado local, só no PC do dono) não tem o `banco` SIM. A loja
 * que JÁ está em lojas.json com o MESMO projeto prova o banco pelo próprio
 * banco: a marca de instalação concluída (só este instalador a escreve) e o
 * registro de migrations não vazio, lidos SÓ-LEITURA pelo mesmo acesso da org
 * que o passo usa (`lerBanco`; null = ensaio, sem rede). Toda dúvida recusa:
 *   - loja fora do cadastro, ou cadastro ilegível: a regra de antes (exige o
 *     caderninho), sem rede;
 *   - o projeto do caderninho não é o que o cadastro registra para esta loja:
 *     NÃO, sem rede (estado adulterado não vira dona de outro projeto);
 *   - loja protegida (IKCOUS/Savy/legado, ou projeto de outra loja): NÃO, sem
 *     rede;
 *   - banco que não responde, ou responde fora do formato: INCERTO;
 *   - banco sem instalação concluída: NÃO.
 * Devolve { nota } (ensaio), {} (provado) ou { r }. A prova NÃO vira SIM no
 * caderninho: os outros passos seguem exigindo o deles. */
async function provaDoBancoPeloCadastro(
  d,
  slug,
  ref,
  prefixo,
  passo,
  lerBanco,
) {
  const rodeBanco = {
    r: resultado(
      NAO,
      `${prefixo}rode banco --aplicar até dar SIM antes do ${passo}. Nada foi lido.`,
    ),
  };
  let lojas;
  try {
    lojas = d.lojasBrutas()?.lojas;
  } catch {
    return rodeBanco;
  }
  if (
    lojas === null ||
    typeof lojas !== "object" ||
    Array.isArray(lojas) ||
    !Object.hasOwn(lojas, slug)
  )
    return rodeBanco;
  const doCadastro = Reflect.get(lojas, slug)?.ref;
  if (doCadastro !== ref) {
    return {
      r: resultado(
        NAO,
        `${prefixo}o projeto do estado local de ${slug} (${textoSeguro(ref, 40)}) não é o que o cadastro da frota (lojas.json) registra para esta loja (${textoSeguro(doCadastro, 40)}): sem o banco SIM do estado local, só aceito a prova do banco do MESMO projeto do cadastro. Nada foi lido.`,
      ),
    };
  }
  // a loja protegida/legada/de outra loja nunca chega à leitura do banco (a
  // guarda A8 do executarPasso já barra antes; aqui de novo porque a leitura
  // do banco não pode depender de quem chama)
  let protegida;
  try {
    protegida = porQueEProtegida(d, slug, ref, passo);
  } catch (erro) {
    return { r: resultado(INCERTO, `${prefixo}${porque(erro)}`) };
  }
  if (protegida) return { r: resultado(NAO, `${prefixo}${protegida}`) };
  if (typeof lerBanco !== "function") return { nota: NOTA_DA_PROVA_DO_BANCO };
  let banco;
  try {
    banco = await lerBanco(ref);
  } catch (erro) {
    return {
      r: resultado(
        INCERTO,
        `${prefixo}o estado local não tem banco SIM e não consegui ler o banco do projeto ${ref} para provar a instalação (${String(erro?.message ?? erro).slice(0, 200)}): sem a prova não digo SIM. Nada foi gravado.`,
      ),
    };
  }
  if (!instalacaoDePe(banco)) {
    return {
      r: resultado(
        NAO,
        `${prefixo}o estado local não tem banco SIM e o banco do projeto ${ref} não mostra a instalação concluída (marca concluída, tabelas em public e ledger com versões): rode banco --aplicar até dar SIM antes do ${passo}. Nada foi gravado.`,
      ),
    };
  }
  return {};
}

/** As condições ANTES de qualquer escrita: loja aberta pelo nova-loja (estado
 * local com projeto e banco SIM, ou o banco provado pelo cadastro, ver acima)
 * e que não é IKCOUS/Savy. Devolve { ref } (com { nota } no ensaio) ou
 * { r: resultado }. `lerBanco(ref)` lê o estado do banco, só leitura, pelo
 * acesso do passo; sem ele (ensaio) não há rede. */
async function preDoDono(
  d,
  slug,
  prefixo = "",
  passo = "definir-dono",
  lerBanco = null,
) {
  const e = await d.estado.ler(slug);
  const cp = e?.passos?.["criar-projeto"];
  if (cp?.veredito !== SIM || !cp.ref) {
    return {
      r: resultado(
        NAO,
        `${prefixo}${passo} só roda em loja aberta pelo nova-loja: o estado local de ${slug} não tem projeto com criar-projeto SIM. Nada foi feito.`,
      ),
    };
  }
  let nota;
  if (e?.passos?.banco?.veredito !== SIM) {
    const prova = await provaDoBancoPeloCadastro(
      d,
      slug,
      cp.ref,
      prefixo,
      passo,
      lerBanco,
    );
    if (prova.r) return { r: prova.r };
    nota = prova.nota;
  }
  let protegida;
  try {
    protegida = porQueEProtegida(d, slug, cp.ref, passo);
  } catch (erro) {
    return { r: resultado(INCERTO, `${prefixo}${porque(erro)}`) };
  }
  if (protegida) return { r: resultado(NAO, `${prefixo}${protegida}`) };
  return nota ? { ref: cp.ref, nota } : { ref: cp.ref };
}

/** A leitura do estado do banco para a prova do preDoDono: as mesmas três
 * consultas do instalador (lerEstado), só-leitura, pela gestão do PASSO (uma
 * renovação do acesso só). */
const lerOBancoDoPasso = (gestao) => async (ref) =>
  await lerEstado(clienteDoInstalador(somenteLeitura(gestao), ref));

async function passoDefinirDono(pedido, d) {
  const { slug } = pedido;
  const { gestao } = contexto(pedido, d);
  const pre = await preDoDono(
    d,
    slug,
    "",
    "definir-dono",
    lerOBancoDoPasso(gestao),
  );
  if (pre.r) return pre.r;
  const { ref } = pre;
  const fechar = (r) => fecharPasso(d, slug, "definir-dono", r, REPETIR_O_DONO);

  let lido;
  try {
    lido = await lerDono(gestao, ref);
  } catch (erro) {
    return await fechar(
      resultado(
        INCERTO,
        `não consegui ler o dono e as administradoras: ${porque(erro)} Nada foi gravado.`,
      ),
    );
  }
  if (lido.tabela === false)
    return await fechar(resultado(NAO, SEM_A_TABELA_DO_DONO));
  const decisao =
    lido.tabela === null ? decidirDono(null) : decidirDono(lido.linhas);
  if (!decisao.gravar)
    return await fechar(resultado(decisao.veredito, decisao.mensagem));

  d.saida.out(
    `definir-dono: ${decisao.mensagem}. Plano: UMA transação (BEGIN; SET LOCAL ROLE postgres; travas; as guardas de novo; INSERT em dono_da_loja com o id lido no banco; conferência pela 88c; COMMIT).`,
  );
  let linhas;
  try {
    linhas = await gestao.consultarBanco(ref, SQL_DEFINIR_DONO);
  } catch (erro) {
    return await fechar(resultadoDoErroDoDono(erro));
  }
  const acao = resultadoDoDono(linhas);
  if (acao === null) {
    return await fechar(
      resultado(
        INCERTO,
        `a escrita respondeu num formato inesperado: não dá para afirmar que gravou. ${REPETIR_O_DONO}`,
      ),
    );
  }
  // a releitura, fora da transação, pelo mesmo critério da 88c
  let depois;
  try {
    depois = await lerDono(gestao, ref);
  } catch (erro) {
    return await fechar(
      resultado(
        INCERTO,
        `a transação respondeu que ${acao === "gravada" ? "gravou" : "a dona já estava cadastrada"}, mas a releitura caiu (${porque(erro)}): sem ela não digo SIM. ${REPETIR_O_DONO}`,
      ),
    );
  }
  const l = depois.tabela === true ? linhaDoDono(depois.linhas) : null;
  if (!l) {
    return await fechar(
      resultado(
        INCERTO,
        `a releitura do dono voltou fora do formato: sem ela não digo SIM. ${REPETIR_O_DONO}`,
      ),
    );
  }
  if (!(l.donos === 1 && l.dono_admin)) {
    return await fechar(
      resultado(
        NAO,
        "a transação respondeu, mas a releitura não acha 1 dono admin nas duas fontes (critério da 88c): algo mudou junto. Confira antes de repetir.",
      ),
    );
  }
  return await fechar(
    resultado(
      SIM,
      acao === "gravada"
        ? "a administradora única agora é a dona da loja (conferido pelo critério da 88c: 1 dono, em auth.users, admin nas duas fontes). Quem estava com o painel aberto recarrega a página (F5)."
        : "a administradora única já era a dona; nada foi gravado.",
    ),
  );
}

// ─── trocar-dono: o SQL e a regra (plano de fechar a loja nova, T1) ─────────
// Trocar a dona redireciona o dinheiro da loja (as chaves de MP e Gmail passam
// a ser da nova: supabase/functions/_shared/dono-da-loja.ts). Quem chama isto
// é o passo trocar-dono (A15, mais abaixo); aqui só o SQL e a decisão.

/** Só leitura, UMA instrução, uma linha, nenhum id nem e-mail na resposta.
 * O e-mail entra como literal SQL pelo literalDoEmail do primeira-admin
 * (aspa dobrada; barra invertida, espaço e controle recusados antes de virar
 * SQL). `contas` = quantas contas têm esse e-mail (sem diferenciar
 * maiúsculas); `nova_admin` = essa conta é admin nas DUAS fontes do cargo;
 * `e_a_dona` = essa conta já é a dona cadastrada; `bloqueada` = essa conta
 * está banida (banned_until no futuro) ou apagada (deleted_at) no Auth do
 * Supabase (IKT06). Só a conta do E-MAIL é olhada: a dona de hoje bloqueada
 * não impede a troca (decisão do sócio, 26/11 ~15h). */
export function sqlDaTroca(email) {
  const lit = literalDoEmail(email);
  return `WITH alvo AS MATERIALIZED (
  SELECT lower(${lit}) AS email
), contas AS MATERIALIZED (
  SELECT u.id, u.email_confirmed_at IS NOT NULL AS confirmada,
         COALESCE(u.banned_until > now(), false) OR u.deleted_at IS NOT NULL AS bloqueada
    FROM auth.users u JOIN alvo ON lower(u.email) = alvo.email
), nas_duas AS MATERIALIZED (
  SELECT u.id
    FROM auth.users u JOIN public.profiles p ON p.id = u.id
   WHERE p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
)
SELECT (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
       (SELECT count(*) FROM contas)::int AS contas,
       COALESCE((SELECT bool_and(c.confirmada) FROM contas c), false) AS confirmada,
       EXISTS (SELECT 1 FROM contas c JOIN nas_duas n ON n.id = c.id) AS nova_admin,
       EXISTS (SELECT 1 FROM contas c JOIN public.dono_da_loja d ON d.user_id = c.id) AS e_a_dona,
       COALESCE((SELECT bool_or(c.bloqueada) FROM contas c), false) AS bloqueada;`;
}

/**
 * A escrita: UMA requisição, sem `parameters` (a database/query do OAuth não
 * os aceita com várias instruções). O e-mail entra SÓ na 4ª instrução, como
 * literal do literalDoEmail num `SET LOCAL`, FORA do dollar-quote (um e-mail
 * com `$trocar_dono$` não fecha o DO); o DO o lê por current_setting. O resto
 * é o molde do SQL_DEFINIR_DONO, e o DO repete TODAS as guardas da leitura:
 *  - READ COMMITTED + as MESMAS travas do primeira-admin e do definir-dono, na
 *    mesma ordem (os três se enfileiram sem deadlock) + LOCK TABLE
 *    dono_da_loja (nenhum INSERT/DELETE à mão corre junto); lock_timeout
 *    vira 55P03 (nada gravado) antes do prazo do pg-meta;
 *  - SET LOCAL ROLE postgres: a tabela só é escrita pelo dono dela;
 *  - a ordem das guardas: sem dono (IKT01) → mais de um dono, fora do desenho
 *    (IKT05) → 0 ou 2+ contas com o e-mail (IKT04) → a conta do e-mail
 *    banida ou apagada no Auth (IKT06; vale também para quem já é a dona, e
 *    só olha a conta NOVA: a dona de hoje bloqueada não impede) → a conta já
 *    é a dona:
 *    admin nas duas = ja_era_dona SEM escrita, senão IKT02 → a nova não é
 *    admin nas duas fontes (IKT02; a linha dela em profiles fica travada FOR
 *    SHARE até o COMMIT) → e-mail não confirmado (IKT03). A trava NÃO impede
 *    o rebaixamento: um definir_cargo que rebaixe a nova ESPERA o COMMIT e
 *    DEPOIS grava. Fica uma janela (a dona antiga rebaixando a nova junto com
 *    a troca) em que a loja termina com uma dona que não é admin; a correção
 *    real fica para uma migration futura no definir_cargo;
 *  - DELETE da dona de hoje e INSERT da nova; a conferência é o critério da
 *    88c dentro da transação (1 apagada, 1 inserida, 1 dono, a nova em
 *    auth.users e admin nas duas fontes), senão IKT05 e nada fica.
 * O resultado (sem id nem e-mail) volta por um GUC de sessão gravado DENTRO
 * da transação: só existe se ela comitou. A dona antiga NÃO perde o cargo de
 * admin aqui (tirar é com a nova, pelo definir_cargo).
 *
 * POR ONDE VAI: SÓ pela database/query da Management API (o pg-meta, via
 * gestao.consultarBanco: uma requisição HTTP com o texto inteiro), NUNCA por
 * um cliente `pg` com conexão reusada. Uma recusa (RAISE dentro do DO) deixa
 * a transação abortada (25P02) até alguém dar ROLLBACK, e uma conexão
 * reusada nesse estado recusa todo comando seguinte. As travas, essas, não
 * ficam presas: o AbortTransaction do Postgres solta na hora as normais e as
 * consultivas de transação (pg_advisory_xact_lock). O risco é a conexão
 * inútil, não a trava.
 */
export function sqlTrocarDono(email) {
  const lit = literalDoEmail(email);
  return `BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '10s';
SET LOCAL ikcous.trocar_dono_email = ${lit};
DO $trocar_dono$
DECLARE
  v_email text := lower(current_setting('ikcous.trocar_dono_email'));
  v_donos integer;
  v_contas integer;
  v_id uuid;
  v_confirmada boolean;
  v_apagadas integer := 0;
  v_linhas integer := 0;
BEGIN
  PERFORM set_config('ikcous.trocar_dono_resultado', '', false);
  PERFORM pg_advisory_xact_lock(hashtext('ikcous.primeira_admin'));
  PERFORM pg_advisory_xact_lock(hashtext('ikcous.definir_dono'));
  LOCK TABLE public.dono_da_loja IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*) INTO v_donos FROM public.dono_da_loja;
  IF v_donos = 0 THEN
    RAISE EXCEPTION 'trocar-dono: a loja nao tem dono' USING ERRCODE = 'IKT01';
  END IF;
  IF v_donos > 1 THEN
    RAISE EXCEPTION 'trocar-dono: mais de um dono (fora do desenho)' USING ERRCODE = 'IKT05';
  END IF;
  SELECT count(*) INTO v_contas FROM auth.users u WHERE lower(u.email) = v_email;
  IF v_contas <> 1 THEN
    RAISE EXCEPTION 'trocar-dono: nenhuma ou mais de uma conta com o e-mail' USING ERRCODE = 'IKT04';
  END IF;
  SELECT u.id INTO v_id FROM auth.users u WHERE lower(u.email) = v_email;
  IF EXISTS (SELECT 1 FROM auth.users u
              WHERE u.id = v_id AND (u.banned_until > now() OR u.deleted_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'trocar-dono: a conta nova esta banida ou apagada' USING ERRCODE = 'IKT06';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dono_da_loja d WHERE d.user_id = v_id) THEN
    IF EXISTS (SELECT 1 FROM auth.users u JOIN public.profiles p ON p.id = u.id
                WHERE u.id = v_id AND p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin') THEN
      PERFORM set_config('ikcous.trocar_dono_resultado',
        json_build_object('acao', 'ja_era_dona', 'donos', v_donos, 'apagadas', 0, 'linhas', 0)::text, false);
      RETURN;
    END IF;
    RAISE EXCEPTION 'trocar-dono: a dona nao e mais admin nas duas fontes' USING ERRCODE = 'IKT02';
  END IF;
  SELECT u.email_confirmed_at IS NOT NULL INTO v_confirmada
    FROM auth.users u JOIN public.profiles p ON p.id = u.id
   WHERE u.id = v_id AND p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
     FOR SHARE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trocar-dono: a nova nao e admin nas duas fontes' USING ERRCODE = 'IKT02';
  END IF;
  IF NOT v_confirmada THEN
    RAISE EXCEPTION 'trocar-dono: e-mail nao confirmado' USING ERRCODE = 'IKT03';
  END IF;

  DELETE FROM public.dono_da_loja;
  GET DIAGNOSTICS v_apagadas = ROW_COUNT;
  INSERT INTO public.dono_da_loja (user_id) VALUES (v_id);
  GET DIAGNOSTICS v_linhas = ROW_COUNT;

  IF v_apagadas <> 1 OR v_linhas <> 1 OR (SELECT count(*) FROM public.dono_da_loja) <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.dono_da_loja d
      JOIN auth.users u ON u.id = d.user_id
      JOIN public.profiles p ON p.id = d.user_id
     WHERE d.user_id = v_id AND p.role = 'admin' AND u.raw_app_meta_data ->> 'role' = 'admin'
  ) THEN
    RAISE EXCEPTION 'trocar-dono: conferencia da 88c falhou' USING ERRCODE = 'IKT05';
  END IF;
  PERFORM set_config('ikcous.trocar_dono_resultado',
    json_build_object('acao', 'trocada', 'donos', 1, 'apagadas', v_apagadas, 'linhas', v_linhas)::text, false);
END
$trocar_dono$;
COMMIT;
SELECT current_setting('ikcous.trocar_dono_resultado', true) AS resultado;`;
}

/** Cada recusa da troca (SQLSTATE IKT.. de dentro da transação, e a mesma
 * lida antes por decidirTroca). Nenhuma grava nada. */
const RECUSAS_DA_TROCA = Object.freeze({
  IKT01:
    "a loja ainda não tem dona cadastrada: não há o que trocar. A primeira dona entra pelo definir-dono",
  IKT02:
    "a pessoa desse e-mail não é administradora nas duas fontes do cargo (perfil e login): a nova dona tem de ser admin antes, nomeada pela dona de hoje no painel",
  IKT03:
    "a pessoa desse e-mail ainda não confirmou o e-mail: peça que abra o link de confirmação e entre na loja uma vez; depois rode de novo",
  IKT04:
    "o e-mail não aponta para exatamente uma conta desta loja (nenhuma, ou mais de uma): confira o e-mail com a nova dona; se houver duas contas, pare e avise o programador",
  IKT05:
    "a conferência pelo critério da 88c (1 dono, em auth.users, admin nas duas fontes) não fecha: pare e avise o programador",
  IKT06: RECUSA_DA_CONTA_BLOQUEADA,
});

const COLUNAS_DA_TROCA =
  "bloqueada,confirmada,contas,donos,e_a_dona,nova_admin";

/** A linha de sqlDaTroca, ou null se veio fora do formato. */
function linhaDaTroca(linhas) {
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    l === null ||
    typeof l !== "object" ||
    Array.isArray(l) ||
    Object.keys(l).sort().join(",") !== COLUNAS_DA_TROCA ||
    !inteiro(l.donos) ||
    !inteiro(l.contas) ||
    typeof l.confirmada !== "boolean" ||
    typeof l.nova_admin !== "boolean" ||
    typeof l.e_a_dona !== "boolean" ||
    typeof l.bloqueada !== "boolean"
  ) {
    return null;
  }
  return l;
}

/**
 * Pura: o retorno de sqlDaTroca → { veredito, mensagem, gravar, codigo }. A
 * MESMA ordem de guardas do DO de sqlTrocarDono. Só `gravar: true` leva à
 * escrita; INCERTO nunca grava nem vira SIM.
 */
export function decidirTroca(linhas) {
  const l = linhaDaTroca(linhas);
  const nao = (codigo) => ({
    veredito: NAO,
    mensagem: `${Reflect.get(RECUSAS_DA_TROCA, codigo)}. Nada foi gravado.`,
    gravar: false,
    codigo,
  });
  if (!l) {
    return {
      veredito: INCERTO,
      mensagem:
        "a leitura da dona e da nova dona voltou fora do formato; nada foi gravado.",
      gravar: false,
      codigo: null,
    };
  }
  if (l.donos === 0) return nao("IKT01");
  if (l.donos > 1) return nao("IKT05");
  if (l.contas !== 1) return nao("IKT04");
  // IKT06 logo depois de IKT04, antes de "já era a dona" (a mesma ordem do DO)
  if (l.bloqueada) return nao("IKT06");
  if (l.e_a_dona) {
    if (!l.nova_admin) return nao("IKT02");
    return {
      veredito: SIM,
      mensagem:
        "esse e-mail já é o da dona cadastrada (admin nas duas fontes do cargo); nada foi gravado.",
      gravar: false,
      codigo: null,
    };
  }
  if (!l.nova_admin) return nao("IKT02");
  if (!l.confirmada) return nao("IKT03");
  return {
    veredito: SIM,
    mensagem:
      "a dona de hoje está cadastrada e a nova é admin nas duas fontes do cargo, com e-mail confirmado",
    gravar: true,
    codigo: null,
  };
}

/** A linha final de sqlTrocarDono → "trocada" | "ja_era_dona" | null (null =
 * qualquer coisa fora do exato: INCERTO). */
export function resultadoDaTroca(linhas) {
  if (!Array.isArray(linhas) || linhas.length !== 1) return null;
  const l = linhas[0];
  if (l === null || typeof l !== "object" || Array.isArray(l)) return null;
  if (Object.keys(l).join(",") !== "resultado") return null;
  if (typeof l.resultado !== "string" || l.resultado === "") return null;
  let r;
  try {
    r = JSON.parse(l.resultado);
  } catch {
    return null;
  }
  if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
  if (Object.keys(r).sort().join(",") !== "acao,apagadas,donos,linhas")
    return null;
  if (r.donos !== 1) return null;
  if (r.acao === "trocada" && r.apagadas === 1 && r.linhas === 1)
    return "trocada";
  if (r.acao === "ja_era_dona" && r.apagadas === 0 && r.linhas === 0)
    return "ja_era_dona";
  return null;
}

// ─── trocar-dono: uma fase só, pelo acesso da org central (A15) ─────────────
// No modelo da org central (01/12/2026) a lojista não tem conta técnica: o
// link de autorização da "dona da conta Supabase" deixou de provar alguma
// coisa (a conta é a da IKCOUS). Decisão do sócio (D1, 26/11): a troca só
// acontece com o pedido por escrito da ASSINANTE do contrato, confirmado por
// um canal JÁ cadastrado antes do pedido, e a outra admin avisada com 48 h
// para contestar. Isso é procedimento (docs/runbooks/ligar-loja-nova.md,
// "Trocar a dona"). Aqui: a leitura, a dupla confirmação no terminal (o nome
// da loja e as 2 primeiras letras do e-mail da dona de HOJE, conferidas no
// banco sem o e-mail sair de lá), a transação e a releitura.

/** As 2 letras: ASCII visível, sem espaço e sem barra invertida (a aspa vai
 * dobrada no literal). */
const RE_LETRAS = /^[!-[\]-~]{2}$/;

/**
 * Só leitura, UMA instrução, uma linha: `donos` = quantas donas a loja tem;
 * `confere` = as 2 primeiras letras do e-mail da dona de hoje são `letras`
 * (sem diferenciar maiúsculas). O e-mail não sai do banco: a resposta é só a
 * contagem e o booleano. Dona sem e-mail (NULL) = false. LANÇA ErroDoComando
 * (sem ecoar) se `letras` foge de RE_LETRAS.
 */
export function sqlDaConfirmacao(letras) {
  if (typeof letras !== "string" || !RE_LETRAS.test(letras)) {
    throw new ErroDoComando(
      "as letras da confirmação precisam ser exatamente 2 caracteres (letra, dígito ou símbolo, sem espaço nem barra invertida); não são impressas.",
      { codigo: "LETRAS" },
    );
  }
  const lit = `'${letras.replaceAll("'", "''")}'`;
  return `SELECT (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
       COALESCE((SELECT bool_and(lower(left(u.email, 2)) = lower(${lit}))
                   FROM public.dono_da_loja d JOIN auth.users u ON u.id = d.user_id), false) AS confere;`;
}

/** A linha de sqlDaConfirmacao, ou null se veio fora do formato. */
function linhaDaConfirmacao(linhas) {
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    l === null ||
    typeof l !== "object" ||
    Array.isArray(l) ||
    Object.keys(l).sort().join(",") !== "confere,donos" ||
    !inteiro(l.donos) ||
    typeof l.confere !== "boolean"
  ) {
    return null;
  }
  return l;
}

/**
 * O e-mail para mostrar (decisão do sócio, 26/11): as 2 primeiras letras,
 * `•••` e o `@domínio` inteiro. Com a parte local de 2 letras ou menos, uma
 * a menos (nunca a parte local inteira). O e-mail inteiro nunca sai.
 */
export function mascararEmail(email) {
  const t = typeof email === "string" ? email.trim() : "";
  const arroba = t.lastIndexOf("@");
  if (arroba < 1) return "•••";
  const letras = Math.min(2, arroba - 1);
  return `${t.slice(0, letras)}•••${t.slice(arroba)}`;
}

const pedirATroca = (slug) =>
  `node scripts/frota/nova-loja.mjs trocar-dono --loja ${slug} --aplicar`;

/** --receber era a fase do código da troca em duas fases (antes da A15). */
const TROCA_EM_UMA_FASE = (slug) =>
  `a troca de dona é uma fase só desde a org central (não há link nem código da dona): rode ${pedirATroca(slug)}. Nada foi feito.`;

const repetirATroca = (slug) =>
  `Para ver quem é a dona agora, rode conferir (só leitura). Repetir ${pedirATroca(slug)} é seguro: ele lê antes, e se a nova já for a dona dá SIM sem gravar.`;

/** O erro da transação da troca → resultado. Só um erro do PRÓPRIO Postgres
 * (SQLSTATE no corpo) prova que o COMMIT não rodou; o resto é INCERTO. */
function resultadoDoErroDaTroca(e, slug) {
  const sqlstate =
    e instanceof ErroDaGestao && e.codigo === "HTTP" ? e.sqlstate : undefined;
  if (typeof sqlstate !== "string") {
    return resultado(
      INCERTO,
      `a resposta não diz se a transação comitou (${porque(e)}). ${repetirATroca(slug)}`,
    );
  }
  const nada = "nada foi gravado e a dona NÃO foi trocada";
  if (Object.hasOwn(RECUSAS_DA_TROCA, sqlstate)) {
    return resultado(
      NAO,
      `${Reflect.get(RECUSAS_DA_TROCA, sqlstate)} (o banco recusou por dentro da transação, SQLSTATE ${sqlstate}: ${nada}).`,
    );
  }
  if (sqlstate === "55P03") {
    return resultado(
      NAO,
      `outro comando segurava a trava do cargo da loja há mais de 10 s (SQLSTATE 55P03); ${nada}. ${repetirATroca(slug)}`,
    );
  }
  if (sqlstate === "42501") {
    return resultado(
      NAO,
      `o banco recusou a transação por permissão (SQLSTATE 42501): provavelmente o SET LOCAL ROLE postgres não valeu por esta API (prova P5 da T1); ${nada}. Não improvise outro caminho, volte a decisão ao programador.`,
    );
  }
  return resultado(
    NAO,
    `o banco recusou a transação (SQLSTATE ${sqlstate}); ${nada}.`,
  );
}

/** Registra o veredito depois que a escrita SAIU. A entrada inteira é
 * substituída (um `pedidoEm` da troca em duas fases sai aqui). Estado que não
 * grava não desfaz o que o banco fez: SIM vira INCERTO. */
async function fecharATroca(d, slug, r) {
  try {
    const e = (await d.estado.ler(slug)) ?? estadoNovo(slug);
    e.passos["trocar-dono"] = {
      veredito: r.veredito,
      em: new Date(d.agora()).toISOString(),
    };
    await d.estado.gravar(slug, e);
  } catch (erro) {
    return resultado(
      r.veredito === SIM ? INCERTO : r.veredito,
      `${r.mensagem} ${porque(erro)} ${repetirATroca(slug)}`,
    );
  }
  return r;
}

/** Depois do e-mail: a leitura, a dupla confirmação, a escrita e a
 * releitura. Antes da escrita nada vai ao estado; depois dela, sempre. */
async function trocarADona(
  pedido,
  d,
  ref,
  email,
  sqlLeitura,
  gestao = contexto(pedido, d).gestao,
) {
  const { slug } = pedido;
  const nadaEscrito = "nada foi escrito e a dona NÃO foi trocada";

  let decisao;
  try {
    const t = await gestao.consultarBanco(ref, SQL_DONO_EXISTE, {
      somenteLeitura: true,
    });
    const tabela =
      Array.isArray(t) && t.length === 1 && typeof t[0]?.tabela === "boolean"
        ? t[0].tabela
        : null;
    if (tabela === false) return resultado(NAO, SEM_A_TABELA_DO_DONO);
    decisao =
      tabela === null
        ? decidirTroca(null)
        : decidirTroca(
            await gestao.consultarBanco(ref, sqlLeitura, {
              somenteLeitura: true,
            }),
          );
  } catch (erro) {
    return resultado(
      INCERTO,
      `não consegui ler a dona de hoje e a conta desse e-mail: ${porque(erro)} Nada foi escrito.`,
    );
  }
  if (!decisao.gravar) return resultado(decisao.veredito, decisao.mensagem);

  const quem = mascararEmail(email);
  d.saida.out(
    `trocar-dono: ${decisao.mensagem}. A troca vai fazer de ${quem} a dona da loja ${slug} (projeto ${ref}). Antes, a dupla confirmação: o nome da loja e as 2 primeiras letras do e-mail da dona de HOJE (a do cadastro na gestão).`,
  );
  const nome = await lerUmaEntrada(
    d,
    "Confirmação 1 de 2: digite o nome da loja (o mesmo do --loja) e tecle Enter: ",
  );
  if (nome !== slug) {
    return resultado(
      NAO,
      `o nome da loja digitado não é ${slug}: a dupla confirmação falhou e ${nadaEscrito}. Rode de novo com cuidado.`,
    );
  }
  const letras = await lerUmaEntrada(
    d,
    "Confirmação 2 de 2: digite as 2 primeiras letras do e-mail da dona de HOJE (a do cadastro na gestão) e tecle Enter: ",
  );
  let sqlConfirmacao;
  try {
    sqlConfirmacao = sqlDaConfirmacao(letras);
  } catch (erro) {
    return resultado(NAO, `${porque(erro)} A troca parou: ${nadaEscrito}.`);
  }
  let conf;
  try {
    conf = linhaDaConfirmacao(
      await gestao.consultarBanco(ref, sqlConfirmacao, {
        somenteLeitura: true,
      }),
    );
  } catch (erro) {
    return resultado(
      INCERTO,
      `não consegui conferir as letras no banco: ${porque(erro)} A troca parou: ${nadaEscrito}.`,
    );
  }
  if (!conf || conf.donos !== 1) {
    return resultado(
      INCERTO,
      `a conferência das letras voltou fora do formato ou a loja não tem UMA dona agora (mudou desde a leitura): ${nadaEscrito}. ${repetirATroca(slug)}`,
    );
  }
  if (!conf.confere) {
    return resultado(
      NAO,
      `as 2 letras não são as do e-mail da dona de hoje desta loja: a dupla confirmação falhou e ${nadaEscrito}. Confira no cadastro da gestão quem é a dona de hoje antes de repetir.`,
    );
  }

  d.saida.out(
    `trocar-dono: dupla confirmação certa. Trocando a dona para ${quem} pelo acesso da org central: UMA transação (BEGIN; SET LOCAL ROLE postgres; travas; as guardas de novo, com IKT06; DELETE+INSERT em dono_da_loja; conferência pela 88c; COMMIT).`,
  );
  const fechar = (r) => fecharATroca(d, slug, r);
  let linhas;
  try {
    linhas = await gestao.consultarBanco(ref, sqlTrocarDono(email));
  } catch (erro) {
    return await fechar(resultadoDoErroDaTroca(erro, slug));
  }
  const acao = resultadoDaTroca(linhas);
  if (acao === null) {
    return await fechar(
      resultado(
        INCERTO,
        `a transação respondeu num formato inesperado: não dá para afirmar que trocou. ${repetirATroca(slug)}`,
      ),
    );
  }
  // a releitura, fora da transação: a nova é a dona única, admin nas duas
  // fontes e com a conta ativa
  let l;
  try {
    l = linhaDaTroca(
      await gestao.consultarBanco(ref, sqlLeitura, { somenteLeitura: true }),
    );
  } catch (erro) {
    return await fechar(
      resultado(
        INCERTO,
        `a transação respondeu que ${acao === "trocada" ? "trocou" : "ela já era a dona"}, mas a releitura caiu (${porque(erro)}): sem ela não digo SIM. ${repetirATroca(slug)}`,
      ),
    );
  }
  if (
    !l ||
    l.donos !== 1 ||
    l.contas !== 1 ||
    !l.e_a_dona ||
    !l.nova_admin ||
    l.bloqueada
  ) {
    return await fechar(
      resultado(
        INCERTO,
        `a transação respondeu, mas a releitura não confirma ${quem} como a dona única (admin nas duas fontes, conta ativa): algo mudou junto. ${repetirATroca(slug)}`,
      ),
    );
  }
  return await fechar(
    resultado(
      SIM,
      acao === "trocada"
        ? `${quem} agora é a dona da loja ${slug} (conferido na releitura: 1 dona, admin nas duas fontes do cargo, conta ativa). As chaves do Mercado Pago e do Gmail passam a ser as dela; a dona antiga continua admin até a nova tirar. Quem estava com o painel aberto recarrega a página (F5).`
        : `${quem} já era a dona da loja ${slug}; nada foi gravado.`,
    ),
  );
}

async function passoTrocarDono(pedido, d) {
  const { slug } = pedido;
  const { gestao } = contexto(pedido, d);
  const pre = await preDoDono(
    d,
    slug,
    "",
    "trocar-dono",
    lerOBancoDoPasso(gestao),
  );
  if (pre.r) return pre.r;
  // o e-mail só existe nesta variável e nos textos SQL (nunca no estado,
  // no cofre, na saída nem na mensagem; o que sai é mascararEmail)
  const email = await lerUmaEntrada(
    d,
    "Digite o e-mail da NOVA dona (o mesmo com que ela entra NA LOJA) e tecle Enter: ",
  );
  let sqlLeitura;
  try {
    sqlLeitura = sqlDaTroca(email);
  } catch {
    return resultado(
      NAO,
      "o texto recebido não tem forma de e-mail (uma linha, com @, sem espaço nem barra invertida, até 254 caracteres); não é impresso. Nada foi lido nem escrito.",
    );
  }
  let r;
  try {
    r = await trocarADona(pedido, d, pre.ref, email, sqlLeitura, gestao);
  } catch (erro) {
    r = resultadoDoErro(erro);
  }
  // defesa na fronteira: nenhuma mensagem leva o e-mail
  return resultado(r.veredito, semOEmail([r.mensagem], email)[0]);
}

/** O que a loja pronta precisa e este comando ainda não faz: aparece como
 * pendente (NÃO) até o passo ser ligado (os motivos estão em AGUARDANDO). */
const PENDENTES = Object.freeze(Object.keys(AGUARDANDO));
/** Os itens que só se conferem dentro do projeto (GET e SQL read_only). */
const ITENS_DO_PROJETO = Object.freeze([
  "banco",
  "ficha",
  "dominio",
  "segredos",
  "reconciliação",
  "functions",
  "login",
  "e-mail de confirmação",
  "mercado pago",
  "admin",
  "definir-dono",
]);
/** O estado real da loja nova no portão (itensDoPortao): lidos na caderneta. */
const ITENS_DO_PORTAO = Object.freeze(["portão", "depois-de-acordar"]);
/** O item do conferir que depende da LOJISTA (não de um passo do dono) e
 * ainda não está feito, ou que este comando não consegue ler: nunca é SIM,
 * então a loja não está "pronta para vender" com ele, mas também não é
 * defeito da instalação. Só existe nos itens do conferir (nunca no estado). */
export const ATENCAO = "ATENÇÃO";
const IDADE_MAXIMA_DA_RODADA_S = 900;

/**
 * O veredito do conjunto: SIM só se TODOS os itens forem SIM; algum NÃO = NÃO;
 * o resto (INCERTO, ou qualquer coisa fora de SIM/NÃO/INCERTO) = INCERTO.
 * Lista vazia não é SIM: nada conferido não prova nada.
 */
export function vereditoGeral(itens) {
  if (!Array.isArray(itens) || itens.length === 0) return NAO;
  const vs = itens.map((i) => i?.veredito);
  if (vs.includes(NAO)) return NAO;
  if (vs.every((v) => v === SIM)) return SIM;
  return INCERTO;
}

/** A gestão que só LÊ: pedir só aceita GET e toda consulta vai read_only.
 * O conferir não tem como escrever, nem por engano de quem chama. */
function somenteLeitura(gestao) {
  return Object.freeze({
    async pedir(modelo, opcoes = {}) {
      if ((opcoes?.metodo ?? "GET") !== "GET") {
        throw new ErroDoComando(
          "conferir é só leitura: um pedido de escrita foi recusado antes da rede.",
        );
      }
      return await gestao.pedir(modelo, opcoes);
    },
    async consultarBanco(ref, sql) {
      return await gestao.consultarBanco(ref, sql, { somenteLeitura: true });
    },
  });
}

/** Por que uma leitura falhou, sem segredo (só mensagem de módulo nosso). */
const porque = (erro) => resultadoDoErro(erro).mensagem;

async function conferirNaLoja(pedido, d, ref, org, item) {
  const naoConferidos = (motivo) => {
    for (const n of ITENS_DO_PROJETO) item(n, INCERTO, motivo);
  };
  const { gestao: gestaoCompleta, token } = contexto(pedido, d);
  const leitura = somenteLeitura(gestaoCompleta);
  // o acesso desta rodada antes de tudo, uma vez: se ele falha, as leituras
  // não tentam renovar de novo (cada renovação gira o refresh)
  try {
    await token();
  } catch (erro) {
    item("projeto", INCERTO, `sem acesso à conta da lojista: ${porque(erro)}`);
    naoConferidos("não conferido: sem acesso à conta da lojista.");
    return;
  }

  let p;
  try {
    p = await leitura.pedir("projeto", { ref });
  } catch (erro) {
    item(
      "projeto",
      INCERTO,
      `não consegui ler o projeto ${ref}: ${porque(erro)}`,
    );
    naoConferidos("não conferido: o projeto não foi lido.");
    return;
  }
  if (org && temOrgDeclarada(p) && !projetoEhDaOrg(p, org)) {
    item("projeto", NAO, `o projeto ${ref} não é da organização ${org}.`);
    naoConferidos("não conferido: o projeto não é o desta loja.");
    return;
  }
  const status = RE_STATUS.test(String(p?.status)) ? p.status : null;
  if (status !== PRONTO) {
    item(
      "projeto",
      status === null ? INCERTO : NAO,
      `o projeto ${ref} está ${status ?? "com status ilegível"}, não ACTIVE_HEALTHY.`,
    );
    naoConferidos("não conferido: SQL só com o projeto ACTIVE_HEALTHY.");
    return;
  }
  item("projeto", SIM, `${ref} ACTIVE_HEALTHY.`);

  // banco: o ledger e a marca do instalador, e os privilégios padrão (o mesmo
  // que o instalador exige para dizer JA_INSTALADA)
  try {
    const cliente = clienteDoInstalador(leitura, ref);
    const estadoDoBanco = await lerEstado(cliente);
    const naFrota = lojaNaFrota(d, pedido.slug);
    const plano = planejarInstalacao(estadoDoBanco, d.arquivos(), {
      atualizarConcluida: !naFrota,
    });
    // o mesmo banco, como se a loja pudesse atualizar: diz se o que falta
    // são só as migrations novas do fim (a loja do cadastro as recebe pelo
    // portão da release, não pelo banco)
    const comoAtualizar = planejarInstalacao(estadoDoBanco, d.arquivos(), {
      atualizarConcluida: true,
    });
    const novas =
      comoAtualizar.acao === "atualizar"
        ? `${comoAtualizar.fila.length} migration(s) nova(s) desta release (a partir de ${comoAtualizar.fila[0].arquivo})`
        : "";
    if (plano.acao === "atualizar") {
      item(
        "banco",
        NAO,
        `a instalação está concluída, mas faltam ${novas}: rode node scripts/frota/nova-loja.mjs banco --loja ${pedido.slug} --aplicar (aplica só as que faltam).`,
      );
    } else if (comoAtualizar.acao === "atualizar") {
      item(
        "banco",
        NAO,
        `a instalação está concluída, mas faltam ${novas}; a loja já está no cadastro da frota, então elas vão pelo aplicar-migrations.yml (portão da release), não pelo banco.`,
      );
    } else if (
      plano.acao === "recusar" &&
      estadoDoBanco.marca === "concluida"
    ) {
      item(
        "banco",
        NAO,
        `a instalação está concluída, mas o ledger não fecha com a pasta de migrations deste checkout: ${String(
          plano.motivo,
        )
          .replace(/^RECUSADO: /, "")
          .slice(0, 300)}`,
      );
    } else if (plano.acao !== "ja_instalada") {
      item(
        "banco",
        NAO,
        `a instalação não está concluída: ${String(plano.motivo ?? plano.acao).slice(0, 300)}`,
      );
    } else {
      // medir o postgres: o current_user aqui é o papel do read_only
      const priv = await lerPrivilegiosPadrao(
        cliente,
        SQL_PRIVILEGIOS_DO_POSTGRES,
      );
      item(
        "banco",
        priv.faltando === "" ? SIM : NAO,
        priv.faltando === ""
          ? `as ${plano.total} migrations da fila estão no ledger, a instalação está concluída e os privilégios padrão de public batem.`
          : `ledger completo e instalação concluída, mas os privilégios padrão de public não batem (falta: ${String(priv.faltando).slice(0, 200)}).`,
      );
    }
  } catch (erro) {
    item(
      "banco",
      INCERTO,
      `não consegui ler o ledger: ${String(erro?.message ?? erro).slice(0, 300)}`,
    );
  }

  // ficha: store_config id = 1 com a marca da migration 20261540000000; e
  // dominio: a ficha declara <slug>.vercel.app (sem ele, 503 na vitrine)
  try {
    const l = linhaDaFicha(await leitura.consultarBanco(ref, SQL_FICHA));
    if (!l) {
      item("ficha", INCERTO, "a leitura da ficha voltou fora do formato.");
      item("dominio", INCERTO, "a leitura da ficha voltou fora do formato.");
    } else if (l.ficha !== 1) {
      item(
        "ficha",
        NAO,
        "public.store_config id = 1 não existe: sem a ficha a loja fica em manutenção (503).",
      );
      item("dominio", NAO, "sem a ficha não há onde declarar o domínio.");
    } else {
      if (l.marca !== MARCA_DA_FICHA)
        item(
          "ficha",
          INCERTO,
          "a ficha id = 1 existe, mas sem a marca da migration 20261540000000: conferir quem a criou.",
        );
      else item("ficha", SIM, "store_config id = 1 com a marca da migration.");
      const esperado = dominioNoCadastro(d, pedido.slug, ref);
      if (l.dominio_publico === esperado)
        item("dominio", SIM, `a ficha declara ${esperado}.`);
      else if (l.dominio_publico === null)
        item(
          "dominio",
          NAO,
          `a ficha está com o domínio vazio: a vitrine fica em manutenção (503). Rode node scripts/frota/nova-loja.mjs dominio --loja ${pedido.slug} --aplicar.`,
        );
      else item("dominio", NAO, outroDominio(l.dominio_publico, esperado));
    }
  } catch (erro) {
    item("ficha", INCERTO, `não consegui ler a ficha: ${porque(erro)}`);
    item("dominio", INCERTO, `não consegui ler a ficha: ${porque(erro)}`);
  }

  // segredos do B1: só NOMES (o segredos-da-loja descarta o digest que a API
  // devolve junto); a reconciliação vem da saude_da_loja() (plano, L3)
  let seg = null;
  try {
    seg = await lerEstadoDosSegredos(leitura, ref);
    if (!seg.pronto) {
      item(
        "segredos",
        INCERTO,
        `o projeto saiu de ACTIVE_HEALTHY durante a conferência (${textoSeguro(seg.status)}).`,
      );
    } else {
      const falta = faltandoNo(seg);
      item(
        "segredos",
        falta.length === 0 ? SIM : NAO,
        falta.length === 0
          ? "todos os nomes existem (functions, Vault e store_config.vapid_public_key); nenhum valor foi lido."
          : `falta: ${falta.join(", ")} (rode segredos --aplicar: ele grava só o que falta, sem substituir).`,
      );
    }
  } catch (erro) {
    item("segredos", INCERTO, `não consegui ler os nomes: ${porque(erro)}`);
  }
  if (!seg?.pronto) {
    item(
      "reconciliação",
      INCERTO,
      "não conferida: os segredos não foram lidos.",
    );
  } else if (!seg.saudeExiste) {
    item(
      "reconciliação",
      NAO,
      "saude_da_loja() não existe neste banco (falta a migration 20261500000000).",
    );
  } else {
    try {
      const r = await leitura.consultarBanco(ref, SQL_SAUDE);
      const saude = Array.isArray(r) && r.length === 1 ? r[0]?.saude : null;
      const idade = saude?.idade_rodada_s;
      const seguidas = saude?.rodadas_degradadas_seguidas;
      if (saude && idade === null) {
        item(
          "reconciliação",
          NAO,
          "ainda não rodou: o cron roda de 10 em 10 min e precisa dos segredos e da function reconciliar-pagamentos. Rode conferir de novo daqui a 10 min.",
        );
      } else if (
        typeof idade !== "number" ||
        !Number.isFinite(idade) ||
        typeof saude?.degradado !== "boolean"
      ) {
        item(
          "reconciliação",
          INCERTO,
          "saude_da_loja() respondeu fora do formato.",
        );
      } else if (saude.degradado) {
        // rodar não basta: a rodada que falha numa etapa (pagamentos,
        // cancelamentos, estornos, contestações) deixa PIX pago sem virar
        // pedido pago (achado ANTES DE CRESCER da revisão Opus do C3)
        item(
          "reconciliação",
          NAO,
          `rodou há ${Math.round(idade)} s, mas DEGRADADA: alguma etapa falhou (rodadas_degradadas_seguidas: ${inteiro(seguidas) ? seguidas : "ilegível"}). Confira o log da function reconciliar-pagamentos e o passo 4 do runbook.`,
        );
      } else if (idade < IDADE_MAXIMA_DA_RODADA_S) {
        item("reconciliação", SIM, `rodou há ${Math.round(idade)} s.`);
      } else {
        item(
          "reconciliação",
          NAO,
          `a última rodada foi há ${Math.round(idade)} s (mais de 15 min): parada? Confira o passo 4 do runbook.`,
        );
      }
    } catch (erro) {
      item(
        "reconciliação",
        INCERTO,
        erro instanceof ErroDaGestao && erro.sqlstate === "42501"
          ? "não conferida: o papel de leitura que o conferir usa não tem permissão para executar saude_da_loja() (SQLSTATE 42501). Não diz se a reconciliação roda ou não."
          : `não consegui ler saude_da_loja(): ${porque(erro)}`,
      );
    }
  }

  // functions: o B2 em ENSAIO (só GET; a fachada somenteLeitura nem tem
  // implantarFuncao), com as mesmas fontes e o mesmo commit da publicação
  try {
    const l = lidoDoB2(
      await executarFunctions(["--projeto", ref, "--canal", pedido.slug], {
        git: d.git,
        cliente: leitura,
        esperar: d.dormir,
        baixarFuncao: comAcessoDaOrg(d.baixarFuncao, token),
      }),
    );
    // o download que falhou ganha a causa provável e o que fazer ANTES da
    // lista (que é cortada), para não sumir no corte (lote 573)
    item(
      "functions",
      l.veredito,
      l.erros.some((x) => RE_DOWNLOAD_FALHOU.test(x))
        ? `${l.corpo}. ${semDownload(ref)} ${l.erros.join("; ").slice(0, 300)}`
        : [l.corpo, ...l.erros].join("; ").slice(0, 600),
    );
  } catch (erro) {
    item(
      "functions",
      INCERTO,
      `não consegui conferir as functions: ${porque(erro)}`,
    );
  }

  // login: o B4 sem aplicar (só GET), no domínio da loja
  try {
    const dominio = dominioNoCadastro(d, pedido.slug, ref);
    const r = await configurarLoginNovo({
      cliente: leitura,
      ref,
      dominio,
      aplicar: false,
    });
    const linhas = (Array.isArray(r?.linhas) ? r.linhas : []).map(String);
    const v = VEREDITOS.has(r?.veredito) ? r.veredito : INCERTO;
    item(
      "login",
      v,
      v === SIM
        ? `endereços de https://${dominio} e gancho de e-mail preparado conferidos.`
        : resumoDoB4(linhas).slice(0, 600),
    );
  } catch (erro) {
    item("login", INCERTO, `não consegui conferir o login: ${porque(erro)}`);
  }

  // e-mail de confirmação (lote 566): o login acima só confere que o gancho
  // está PREPARADO (desligado é o certo até o Gmail). Para vender, a loja
  // precisa do e-mail saindo: o gancho ligado E o Gmail da lojista
  try {
    const e = await lerEmailDaLojaNova({ cliente: leitura, ref });
    if (e.ligado && e.gmail) {
      item(
        "e-mail de confirmação",
        SIM,
        "o gancho de e-mail está ligado, com o Gmail da loja cadastrado no painel.",
      );
    } else if (e.ligado) {
      item(
        "e-mail de confirmação",
        NAO,
        "o gancho de e-mail está LIGADO sem o Gmail da loja: todo e-mail do login falha (inclusive a confirmação de conta). Conferir antes de entregar a loja.",
      );
    } else if (e.gmail) {
      item(
        "e-mail de confirmação",
        NAO,
        `o Gmail da loja já está cadastrado, mas o gancho de e-mail continua desligado: rode node scripts/frota/nova-loja.mjs ligar-email --loja ${pedido.slug} --aplicar.`,
      );
    } else {
      item(
        "e-mail de confirmação",
        ATENCAO,
        "a lojista ainda não cadastrou o Gmail no painel; até lá o gancho fica desligado e o e-mail de confirmação não sai pela loja (Parte B do roteiro; depois, o ligar-email).",
      );
    }
  } catch (erro) {
    item(
      "e-mail de confirmação",
      INCERTO,
      `não consegui conferir o e-mail de confirmação: ${porque(erro)}`,
    );
  }

  // Mercado Pago (lote 566): nenhum código deste repositório lê, de fora, se
  // a lojista ligou o MP no painel; o item nunca é SIM e impede o "pronta"
  item(
    "mercado pago",
    ATENCAO,
    "a conferir pela lojista no painel: este comando não lê se o Mercado Pago está ligado; sem ele a loja não recebe pagamento (Parte B do roteiro).",
  );

  // o dono (critério da 88c), lido UMA vez para os itens admin e definir-dono
  let dono;
  try {
    dono = { lido: await lerDono(leitura, ref) };
  } catch (erro) {
    dono = { erro };
  }
  // true/false; null = não deu para ler (nunca vira SIM)
  const donoEAdmin = () => {
    if (dono.lido?.tabela === false) return false;
    const l = dono.lido?.tabela === true ? linhaDoDono(dono.lido.linhas) : null;
    return l === null ? null : l.donos === 1 && l.dono_admin;
  };

  // admin: o dono cadastrado é admin nas duas fontes do cargo (depois do
  // definir-dono, a dona pode ter nomeado outras, e TODAS têm de estar nas
  // duas: admin só numa fonte foi gravada fora da definir_cargo), ou, sem
  // isso, exatamente 1 admin com admin nas duas fontes (antes do definir-dono)
  try {
    const r = await leitura.consultarBanco(ref, SQL_ADMINS);
    const l = Array.isArray(r) && r.length === 1 ? r[0] : null;
    if (!l || !inteiro(l.admins) || !inteiro(l.nas_duas)) {
      item(
        "admin",
        INCERTO,
        "a contagem de administradoras voltou fora do formato.",
      );
    } else if (l.admins === 1 && l.nas_duas === 1) {
      item(
        "admin",
        SIM,
        "1 administradora, com admin nas duas fontes do cargo.",
      );
    } else if (
      l.admins > 1 &&
      l.nas_duas === l.admins &&
      donoEAdmin() === true
    ) {
      item(
        "admin",
        SIM,
        `o dono cadastrado é admin nas duas fontes do cargo (critério da 88c); a loja tem ${l.admins} administradoras (${l.nas_duas} nas duas), nomeadas depois da abertura.`,
      );
    } else if (l.admins > 1 && donoEAdmin() === null) {
      item(
        "admin",
        INCERTO,
        `achei ${l.admins} administradoras e não consegui ler se o dono cadastrado é uma delas: ${dono.erro ? porque(dono.erro) : "a leitura do dono voltou fora do formato."}`,
      );
    } else if (l.admins === 0) {
      item(
        "admin",
        NAO,
        "a loja não tem administradora: rode primeira-admin --aplicar.",
      );
    } else {
      item(
        "admin",
        NAO,
        `esperava 1 administradora com admin nas duas fontes do cargo; achei ${l.admins} (${l.nas_duas} nas duas). Conferir antes de entregar a loja.`,
      );
    }
  } catch (erro) {
    item(
      "admin",
      INCERTO,
      `não consegui contar as administradoras: ${porque(erro)}`,
    );
  }

  // definir-dono: o critério da 88c (1 dono, em auth.users, admin nas duas)
  if (dono.erro) {
    item(
      "definir-dono",
      INCERTO,
      `não consegui ler o dono: ${porque(dono.erro)}`,
    );
  } else {
    const { lido } = dono;
    if (lido.tabela === false) {
      item("definir-dono", NAO, SEM_A_TABELA_DO_DONO);
    } else {
      const l = lido.tabela === true ? linhaDoDono(lido.linhas) : null;
      if (!l)
        item(
          "definir-dono",
          INCERTO,
          "a leitura do dono voltou fora do formato.",
        );
      else if (l.donos === 1 && l.dono_admin)
        item(
          "definir-dono",
          SIM,
          "1 dono cadastrado, admin nas duas fontes do cargo (critério da 88c).",
        );
      else if (l.donos === 0 && decidirDono(lido.linhas).gravar)
        item(
          "definir-dono",
          NAO,
          "sem dono cadastrado: rode definir-dono --aplicar (a administradora única vira a dona).",
        );
      else item("definir-dono", NAO, decidirDono(lido.linhas).mensagem);
    }
  }
}

/**
 * Os dois itens do estado REAL da loja nova (02/12/2026), só leitura:
 *  - portão: em preparo (adormecida na caderneta, ainda fora do portão: a
 *    versão nova não a confere) ou no portão (ativa); nunca SIM em preparo;
 *  - depois-de-acordar: SIM só com ela ATIVA e o registro do
 *    `estado-da-loja --depois-de-acordar` dizendo SIM. Esse comando só sai com
 *    código 0 e não grava nada: o registro vem de `d.lerDepoisDeAcordar(slug)`
 *    ("SIM"/"NÃO"/outro), que a linha de comando real NÃO tem (INCERTO). Ele
 *    não cobre as functions (a prontidão do --acordar trata function faltando
 *    sem mudança como AVISO): o item `functions` continua exigido, e "pronta
 *    para vender" é todos SIM.
 */
async function itensDoPortao(d, pedido, ref, item) {
  const { slug } = pedido;
  const c = await lerLinhaDaCaderneta(d, pedido);
  const verCom = `node scripts/frota/estado-da-loja.mjs --ver --loja ${slug}`;
  let ativa = false;
  let portao;
  if (c.erro) {
    portao = [
      INCERTO,
      `não consegui ler a caderneta: ${c.erro} (veja o estado com ${verCom}, pelo MCP)`,
    ];
  } else if (c.semLinha) {
    portao = [
      NAO,
      "a loja não está na caderneta (frota_lojas): rode o SQL que o cadastro-da-loja.mjs imprime (a loja nasce em preparo).",
    ];
  } else if (c.linha.ref !== ref) {
    portao = [
      NAO,
      `a caderneta mostra a loja com o ref ${c.linha.ref}, e o estado local tem o ${ref}: não é a mesma loja.`,
    ];
  } else if (c.linha.estado === ESTADO_EM_PREPARO) {
    portao = [
      NAO,
      "em preparo: adormecida na caderneta, ainda fora do portão (a versão nova não a confere). Entra pelo estado-da-loja.mjs --acordar, que só imprime a ordem depois de conferir a prontidão da loja.",
    ];
  } else if (c.linha.estado === "ativa") {
    ativa = true;
    portao = [
      SIM,
      "no portão: ativa na caderneta; toda versão nova a confere.",
    ];
  } else {
    portao = [
      NAO,
      `a caderneta mostra a loja ${textoSeguro(c.linha.estado, 20)}: fora do portão.`,
    ];
  }
  item("portão", ...portao);
  const COMO = `Rode node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja ${slug} --ref ${ref} --sha <o --sha da instrução de acordar> --base <a --base da instrução> e confira que saiu OK. O item functions também precisa de SIM: ele não substitui o outro.`;
  if (!ativa) {
    item(
      "depois-de-acordar",
      portao[0] === INCERTO ? INCERTO : NAO,
      portao[0] === INCERTO
        ? "não conferido: a caderneta não foi lida."
        : "ainda não: a loja não está ativa no portão, então o --depois-de-acordar não rodou (ele vem depois do --acordar).",
    );
    return;
  }
  let registro;
  try {
    registro =
      typeof d.lerDepoisDeAcordar === "function"
        ? await d.lerDepoisDeAcordar(slug)
        : undefined;
  } catch {
    registro = undefined;
  }
  if (registro === SIM) {
    item(
      "depois-de-acordar",
      SIM,
      "o --depois-de-acordar deu SIM. Ele não substitui o item functions: pronta para vender exige todos os itens SIM.",
    );
  } else if (registro === NAO) {
    item(
      "depois-de-acordar",
      NAO,
      `o --depois-de-acordar não deu SIM. ${COMO}`,
    );
  } else {
    item(
      "depois-de-acordar",
      INCERTO,
      `o --depois-de-acordar não deixa registro que este comando leia. ${COMO}`,
    );
  }
}

async function passoConferir(pedido, d) {
  const { slug } = pedido;
  const itens = [];
  const item = (nome, veredito, detalhe) =>
    itens.push({ item: nome, veredito, detalhe });
  const cp = (await d.estado.ler(slug))?.passos?.["criar-projeto"];
  if (cp?.ref) {
    await conferirNaLoja(pedido, d, cp.ref, cp.org, item);
    await itensDoPortao(d, pedido, cp.ref, item);
  } else {
    item(
      "projeto",
      NAO,
      "o estado local não tem projeto: rode criar-projeto --aplicar.",
    );
    for (const n of [...ITENS_DO_PROJETO, ...ITENS_DO_PORTAO])
      item(n, NAO, "não conferido: a loja ainda não tem projeto.");
  }
  for (const p of PENDENTES) {
    item(
      p,
      NAO,
      `pendente: passo ${p} ainda não ligado (${Reflect.get(AGUARDANDO, p)})`,
    );
  }
  d.saida.out(
    [
      `Conferência da loja ${slug} (só leitura; nada foi gravado):`,
      ...itens.map((i) => `  [${i.veredito}] ${i.item}: ${i.detalhe}`),
    ].join("\n"),
  );
  return { ...resumoDoConferir(itens), itens };
}

/**
 * O veredito e a frase do conferir (lote 566). "pronta para vender" SÓ com
 * TODOS os itens SIM. ATENÇÃO (o que é da lojista, ou o que este comando não
 * lê) conta como NÃO no veredito — a loja não está pronta —, e a frase diz
 * isso sem chamar de defeito: com só ATENÇÃO fora do SIM, "ainda não está
 * pronta para vender: falta o que é da lojista". Lista vazia é NÃO.
 */
export function resumoDoConferir(itens) {
  const lista = Array.isArray(itens) ? itens : [];
  const veredito = vereditoGeral(
    lista.map((i) => (i?.veredito === ATENCAO ? { ...i, veredito: NAO } : i)),
  );
  if (veredito === SIM) {
    return resultado(
      SIM,
      `a loja está pronta para vender: os ${lista.length} itens deram SIM.`,
    );
  }
  const fora = lista.filter((i) => i?.veredito !== SIM);
  const daLojista = fora.filter((i) => i.veredito === ATENCAO);
  if (fora.length > 0 && daLojista.length === fora.length) {
    return resultado(
      veredito,
      `a loja ainda não está pronta para vender: os ${lista.length - fora.length} itens da instalação deram SIM, e falta o que é da lojista (ATENÇÃO): ${daLojista.map((i) => i.item).join(", ")}.`,
    );
  }
  return resultado(
    veredito,
    `a loja ainda não está pronta para vender: ${lista.length - fora.length} de ${lista.length} itens SIM; não SIM: ${fora.map((i) => `${i.item}${i.veredito === ATENCAO ? " (ATENÇÃO)" : ""}`).join(", ")}.`,
  );
}

// ─── ensaio ─────────────────────────────────────────────────────────────────

const ENSAIO = "ENSAIO (nada gravado nem enviado; rode com --aplicar):";

async function ensaio(pedido, d) {
  const { passo, slug } = pedido;
  const e = await d.estado.ler(slug);
  const passos = e?.passos ?? {};
  if (passo === "autorizar") {
    if (pedido.receber === true) {
      if (!d.orgCentral().slug)
        return resultado(
          NAO,
          `${ENSAIO} preencha o slug da organização central antes de receber a autorização.`,
        );
      if (passos.abrir?.veredito !== SIM)
        return resultado(
          NAO,
          `${ENSAIO} a org central não tem autorização aberta (rode autorizar).`,
        );
      return resultado(
        INCERTO,
        `${ENSAIO} leria o código pela entrada e conferiria a organização com o acesso recebido. Só depois gravaria o refresh no cofre DPAPI sob ${slug}.`,
      );
    }
    if (!pedido.clientId || !pedido.redirect)
      return resultado(
        NAO,
        `${ENSAIO} autorizar precisa de --client-id e --redirect.`,
      );
    return resultado(
      INCERTO,
      `${ENSAIO} leria o client_secret pela entrada, guardaria a autorização pendente da org (PKCE) no cofre DPAPI sob ${slug} e imprimiria o link e os passos do dono.`,
    );
  }
  if (passo === "abrir") {
    if (!pedido.clientId || !pedido.redirect)
      return resultado(
        NAO,
        `${ENSAIO} abrir precisa de --client-id e --redirect.`,
      );
    return resultado(
      INCERTO,
      `${ENSAIO} leria o client_secret pela entrada, guardaria a autorização pendente (PKCE) no cofre DPAPI e imprimiria o link e os passos da lojista.`,
    );
  }
  if (passo === "receber") {
    if (passos.abrir?.veredito !== SIM)
      return resultado(
        NAO,
        `${ENSAIO} a loja não tem autorização aberta (rode abrir).`,
      );
    return resultado(
      INCERTO,
      `${ENSAIO} leria o código pela entrada, trocaria pelo acesso e gravaria o refresh no cofre DPAPI antes de qualquer uso.`,
    );
  }
  if (passo === "endereco-livre") {
    const { alvo, r } = alvoNaVercel(d, slug);
    if (r) return resultado(r.veredito, `${ENSAIO} ${r.mensagem}`);
    const ocupado = enderecoOcupadoNoCadastro(d, slug, e);
    if (ocupado) return resultado(NAO, `${ENSAIO} ${ocupado}`);
    return resultado(
      INCERTO,
      `${ENSAIO} só leria pela CLI da Vercel (escopo ${alvo.escopo}) se ${alvo.host} já está no projeto ${alvo.id}: nada é reservado. Já no projeto = NÃO (ocupado); fora dele = SIM.`,
    );
  }
  if (passo === "endereco") {
    const { alvo, r } = alvoNaVercel(d, slug);
    if (r) return resultado(r.veredito, `${ENSAIO} ${r.mensagem}`);
    const ocupado = enderecoOcupadoNoCadastro(d, slug, e);
    if (ocupado) return resultado(NAO, `${ENSAIO} ${ocupado}`);
    if (passos["criar-projeto"]?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode criar-projeto até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} leria a caderneta (a loja tem de estar ADORMECIDA lá, com o ref ${passos["criar-projeto"].ref}; nada é reservado sem isso) e só então leria pela CLI da Vercel (escopo ${alvo.escopo}) se ${alvo.host} já está no projeto ${alvo.id}; se não estiver, registraria o pedido no estado, reservaria o endereço e releria; depois confere que o porteiro responde 503 adormecida com o ref da loja, e DESFAZ a reserva se vier outra resposta. Já no projeto com o pedido desta loja = confere o porteiro sem reservar; sem esse pedido = INCERTO; de outra conta = NÃO.`,
    );
  }
  if (passo === "criar-projeto") {
    const org = pedido.org ?? d.orgCentral().slug;
    if (!org)
      return resultado(
        NAO,
        `${ENSAIO} org central ainda não criada (slug null em scripts/frota/org-central.json).`,
      );
    const ref = passos["criar-projeto"]?.ref;
    return resultado(
      INCERTO,
      ref
        ? `${ENSAIO} o projeto ${ref} já está no estado local; conferiria a organização ${org} e esperaria ACTIVE_HEALTHY, sem criar outro.`
        : `${ENSAIO} conferiria que a autorização cobre só a organização ${org}, procuraria o projeto ${nomeDoProjeto(slug)} pelo nome e, se não houver, criaria em ${REGIAO} com senha forte guardada só no cofre DPAPI; depois esperaria ACTIVE_HEALTHY por até ${PRAZO_ATIVO_MS / 60_000} min.`,
    );
  }
  if (passo === "banco") {
    if (passos["criar-projeto"]?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode criar-projeto até dar SIM antes.`);
    const plano = planejarInstalacao(
      {
        tabelasEmPublic: 0,
        ledgerExiste: false,
        versoesNoLedger: [],
        marca: "ausente",
      },
      d.arquivos(),
    );
    if (plano.acao === "recusar")
      return resultado(NAO, `${ENSAIO} ${plano.motivo}`);
    return resultado(
      INCERTO,
      `${ENSAIO} a fila desta pasta tem ${plano.total} migrations; com --aplicar, só com o HEAD no topo do ramo da release, e as migrations lidas DO COMMIT (nunca da pasta); num banco vazio iriam uma por chamada, cada uma com o registro no ledger na mesma transação; o que já estiver no ledger não é repetido. Numa loja que este comando já instalou e que uma release deixou para trás (e que ainda não está no cadastro da frota), só as migrations novas do fim iriam; recusa sem dano mantém o SIM do banco.`,
    );
  }
  if (passo === "ficha") {
    if (passos.banco?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode banco até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} leria store_config id = 1 (só leitura) e a chave publishable, e geraria o SQL de frota_lojas e a entrada de lojas.json sem executar.`,
    );
  }
  if (passo === "dominio") {
    if (passos.ficha?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode ficha até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} leria store_config id = 1 (só leitura); com o domínio vazio, mandaria UM UPDATE que só grava ${dominioDaLoja(slug)} se continuar vazio, e releria. Domínio igual = SIM sem gravar; outro domínio = NÃO, sem sobrescrever.`,
    );
  }
  if (passo === "criar-dona") {
    // nem o e-mail é pedido: sem --aplicar não há o que fazer com ele
    const pre = await preDoDono(d, slug, `${ENSAIO} `, "criar-dona");
    if (pre.r) return pre.r;
    return resultado(
      INCERTO,
      `${ENSAIO} exigiria um terminal interativo, pediria o e-mail da dona DUAS vezes pela entrada (divergente = NÃO) e leria (só leitura) se o projeto ${pre.ref} já tem conta com esse e-mail (se tiver, PARA sem alterar nada); depois leria a chave de serviço da loja pela autorização da org (só na memória), criaria a conta JÁ CONFIRMADA no Auth da loja com uma senha provisória forte, conferiria por releitura e mostraria a senha UMA vez, só na tela, sozinha na segunda mensagem pronta do WhatsApp (nunca na saída, no estado nem em log).${pre.nota ? ` ${pre.nota}` : ""}`,
    );
  }
  if (passo === "primeira-admin") {
    // nem o e-mail é pedido: sem --aplicar não há o que fazer com ele
    if (passos.banco?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode banco até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} pediria o e-mail pela entrada, leria a conta e as administradoras (só leitura) e, se a conta for única, confirmada e a loja não tiver administradora, mandaria UMA transação: BEGIN; SET LOCAL ROLE postgres; as guardas de novo; UPDATE do cargo; conferência 1,1,1; COMMIT.`,
    );
  }
  if (passo === "segredos") {
    if (passos.banco?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode banco até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} leria os NOMES dos secrets e do Vault (nenhum valor) e gravaria só o que falta, sem substituir nada: MP_CHAVES_ENCRYPTION_KEY, RECONCILIACAO_SECRET com o mesmo valor no Vault (e reconciliacao_url), e o par VAPID com a pública em store_config; depois conferiria por releitura.`,
    );
  }
  if (passo === "functions") {
    if (passos["criar-projeto"]?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode criar-projeto até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} só com o HEAD no topo do ramo da release, publicaria uma por vez as functions do canal da loja (com o verify_jwt do supabase/config.toml), conferindo cada uma no GET /functions; as que já estão certas no ar seriam puladas.`,
    );
  }
  if (passo === "login") {
    if (passos["criar-projeto"]?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode criar-projeto até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} acertaria site_url e a lista de endereços de volta para https://${dominioDaLoja(slug)} e prepararia o gancho de e-mail DESLIGADO (o segredo gerado na hora nas duas pontas), sem substituir meia configuração.`,
    );
  }
  if (passo === "definir-dono") {
    const pre = await preDoDono(d, slug, `${ENSAIO} `);
    if (pre.r) return pre.r;
    return resultado(
      INCERTO,
      `${ENSAIO} leria (só leitura) o dono e as administradoras do projeto ${pre.ref}; sem dono e com UMA administradora (nas duas fontes do cargo, e-mail confirmado), mandaria UMA transação: BEGIN; SET LOCAL ROLE postgres; travas; as guardas de novo; INSERT em dono_da_loja com o id lido no banco (nenhum e-mail); conferência pela 88c; COMMIT. Dono igual = SIM sem gravar; qualquer outro caso = NÃO.${pre.nota ? ` ${pre.nota}` : ""}`,
    );
  }
  if (passo === "trocar-dono") {
    // nem o e-mail nem a confirmação são pedidos: sem --aplicar não há o que
    // fazer com eles
    const pre = await preDoDono(d, slug, `${ENSAIO} `, "trocar-dono");
    if (pre.r) return pre.r;
    return resultado(
      INCERTO,
      `${ENSAIO} pediria o e-mail da nova dona pela entrada e leria (só leitura, pelo acesso da org central) a dona de hoje e a conta desse e-mail no projeto ${pre.ref}; só com a troca possível (dona cadastrada; a nova admin nas duas fontes do cargo, com e-mail confirmado e conta ativa) pediria a dupla confirmação — o nome da loja e as 2 primeiras letras do e-mail da dona de HOJE, conferidas no banco sem ler o e-mail — e só com ela certa mandaria UMA transação (as guardas de novo, com IKT06; DELETE+INSERT em dono_da_loja; conferência pela 88c; COMMIT) e releria. Confirmação errada = NÃO sem escrever.${pre.nota ? ` ${pre.nota}` : ""}`,
    );
  }
  if (passo === "redefinir-dona") {
    // nem o e-mail é pedido: sem --aplicar não há o que fazer com ele
    const pre = await preDoDono(d, slug, `${ENSAIO} `, "redefinir-dona");
    if (pre.r) return pre.r;
    return resultado(
      INCERTO,
      `${ENSAIO} exigiria um terminal interativo, pediria o e-mail da dona DUAS vezes pela entrada (divergente = NÃO) e leria (só leitura) a conta e public.dono_da_loja no projeto ${pre.ref} (exigindo 1 conta confirmada, ativa e, se houver dona cadastrada, que seja a própria dona); depois leria a chave de serviço da loja pela autorização da org (só na memória), trocaria a senha pelo Auth da loja (PUT, jamais DELETE) por uma nova senha provisória forte, conferiria por releitura que o hash da senha mudou e mostraria a senha UMA vez, só na tela, sozinha na segunda mensagem pronta do WhatsApp (nunca na saída, no estado nem em log).${pre.nota ? ` ${pre.nota}` : ""}`,
    );
  }
  if (passo === "ligar-email") {
    if (passos["criar-projeto"]?.veredito !== SIM)
      return resultado(NAO, `${ENSAIO} rode criar-projeto até dar SIM antes.`);
    return resultado(
      INCERTO,
      `${ENSAIO} leria o Auth, os nomes dos secrets, as functions e (só leitura) se o Gmail da loja está cadastrado; só com tudo certo (auth-send-email ativa e sem exigir login, gancho preparado para este projeto, Gmail cadastrado) ligaria o gancho de e-mail e subiria o limite para 30 e-mails/h (nunca baixa um maior), e releria. Faltando qualquer coisa = NÃO sem gravar.`,
    );
  }
  // conferir
  return resultado(
    INCERTO,
    `${ENSAIO} ${passos["criar-projeto"]?.ref ? `leria (só leitura) o projeto ${passos["criar-projeto"].ref}` : "a loja ainda não tem projeto no estado local; com projeto, leria (só leitura)"}: status, ${ITENS_DO_PROJETO.join(", ")}; leria a caderneta (${ITENS_DO_PORTAO.join(", ")}: em preparo ou no portão) e listaria como pendente: ${PENDENTES.join(", ")}.`,
  );
}

// ─── o despachante ──────────────────────────────────────────────────────────

const EXECUTORES = Object.freeze({
  autorizar: passoAutorizar,
  abrir: passoAbrir,
  receber: passoReceber,
  "endereco-livre": passoEnderecoLivre,
  endereco: passoEndereco,
  "criar-projeto": passoCriarProjeto,
  banco: passoBanco,
  ficha: passoFicha,
  dominio: passoDominio,
  segredos: passoSegredos,
  functions: passoFunctions,
  login: passoLogin,
  "criar-dona": passoCriarDona,
  "redefinir-dona": passoRedefinirDona,
  "primeira-admin": passoPrimeiraAdmin,
  "definir-dono": passoDefinirDono,
  "trocar-dono": passoTrocarDono,
  "ligar-email": passoLigarEmail,
  conferir: passoConferir,
});

/** As dependências reais só nascem se o chamador não as deu (o teste dá todas). */
function completar(deps) {
  const d = { ...deps };
  d.fetch ??= globalThis.fetch;
  d.agora ??= Date.now;
  d.dormir ??= (ms) => new Promise((ok) => setTimeout(ok, ms));
  d.aleatorio ??= randomBytes;
  d.saida ??= { out: console.log, err: console.error };
  // com o SHA (o passo banco, lote 573): as migrations DO COMMIT aprovado;
  // sem ele (o ensaio e o conferir, só leitura): as da pasta
  d.arquivos ??= (sha) =>
    sha === undefined ? arquivosDoRepo() : arquivosDoCommit(sha);
  d.lojasBrutas ??= () => JSON.parse(readFileSync(CAMINHO_LOJAS, "utf8"));
  d.canaisBrutos ??= () =>
    JSON.parse(
      readFileSync(
        path.join(path.dirname(CAMINHO_LOJAS), "canais-de-backend.json"),
        "utf8",
      ),
    );
  d.politica ??= () =>
    JSON.parse(
      readFileSync(
        path.join(path.dirname(CAMINHO_LOJAS), "politica.json"),
        "utf8",
      ),
    );
  // d.vercel (a CLI da Vercel) fica SEM padrão, como o baixarFuncao: o real
  // (rodarVercelPeloCli) só entra pela linha de comando, em principal(); um
  // teste que esquece o dublê nunca chega à Vercel de verdade.
  // d.sondar (a conferência do porteiro pelo endereço real) também fica SEM
  // padrão: só a linha de comando o liga (principal).
  d.lerCaderneta ??= lerCadernetaPadrao;
  d.orgCentral ??= () => carregarOrgCentral();
  d.cofre ??= criarCofreDpapi();
  d.cofreDoBanco ??= criarCofreDpapi({
    pasta: pastaPadraoDoCofreDoBanco(),
  });
  d.estado ??= criarEstadoEmArquivo();
  d.telaDoDono ??= telaDoDonoReal();
  d.git ??= gitReal();
  // d.baixarFuncao fica SEM padrão aqui: sem ele, o functions-da-loja nunca
  // dá uma function no ar como igual ao commit (republica com --aplicar;
  // INCERTO no conferir). O real (o download do portão, pelo CLI) só entra
  // pela linha de comando, em principal(): um teste que esquece o dublê
  // nunca chega ao CLI de verdade.
  return d;
}

/**
 * Roda UM passo. `pedido` = { passo, slug, aplicar, clientId?, redirect?,
 * org?, nome? }. Devolve { passo, veredito, mensagem } (o conferir também
 * `itens`) e imprime a linha do veredito. Nunca lança: erro vira NÃO ou
 * INCERTO com mensagem sem segredo.
 */
export async function executarPasso(pedidoRecebido, deps = {}) {
  const passo = pedidoRecebido?.passo;
  let pedido = pedidoRecebido;
  let r;
  let d;
  const leitor = deps.lerEntrada === undefined ? criarLeitorDeLinhas() : null;
  try {
    if (passo === "autorizar") {
      // o passo da ORG: sem --loja; o estado e a trava são os da chave da org
      if (pedido.slug !== undefined) {
        r = resultado(
          NAO,
          "autorizar é da org central inteira: não leva --loja. Nada foi feito.",
        );
      } else {
        pedido = { ...pedido, slug: chaveDaOrg() };
      }
    }
    if (r) {
      // recusado acima
    } else if (!PASSOS.includes(passo)) {
      r = resultado(NAO, `passo desconhecido: ${textoSeguro(passo)}`);
    } else if (passo === "abrir" || passo === "receber") {
      r = resultado(NAO, USE_AUTORIZAR);
    } else if (
      typeof pedido.slug !== "string" ||
      !RE_PROJETO.test(pedido.slug)
    ) {
      r = resultado(NAO, "loja inválida (minúsculas, dígitos e hífen).");
    } else if (pedido.org !== undefined && !RE_ORG.test(String(pedido.org))) {
      r = resultado(NAO, "--org fora do formato.");
    } else if (Object.hasOwn(AGUARDANDO, passo)) {
      r = resultado(NAO, Reflect.get(AGUARDANDO, passo));
    } else if (passo === "trocar-dono" && pedido.receber === true) {
      r = resultado(NAO, TROCA_EM_UMA_FASE(pedido.slug));
    } else if (passo !== "autorizar" && slugQueNaoCabe(pedido.slug)) {
      // TODO passo de loja: nome que não cabe no cadastro, que é a chave do
      // cofre da org ou cujo segredo seria o da org, para antes de rede e estado
      r = resultado(NAO, slugQueNaoCabe(pedido.slug));
    } else if (
      PASSOS_DA_DONA.includes(passo) &&
      LOJAS_PROTEGIDAS.includes(pedido.slug)
    ) {
      r = resultado(
        NAO,
        `a loja ${pedido.slug}: o ${passo} nunca roda nas lojas que já vendem (IKCOUS e Savy); o dono delas é cadastrado pelo dono do produto (docs/runbooks/definir-o-dono-da-loja.md). Nada foi feito.`,
      );
    } else if (
      PASSOS_DA_DONA.includes(passo) &&
      LOJAS_LEGADAS.includes(pedido.slug)
    ) {
      r = resultado(NAO, recusaDoLegado(pedido.slug, passo));
    } else if (
      passo === "ligar-email" &&
      [...LOJAS_PROTEGIDAS, ...LOJAS_LEGADAS].includes(pedido.slug)
    ) {
      r = resultado(NAO, recusaDoLigarEmail(pedido.slug));
    }
    if (!r) {
      d = completar(
        leitor ? { ...deps, lerEntrada: (p) => leitor.ler(p) } : deps,
      );
      // A8: o estado local apontando o projeto de OUTRA loja para qualquer
      // passo que escreve, antes de rede, entrada, cofre e estado
      if (PASSOS_QUE_ESCREVEM.includes(passo)) {
        const ref = (await d.estado.ler(pedido.slug))?.passos?.["criar-projeto"]
          ?.ref;
        const alheio =
          typeof ref === "string" ? refAlheio(d, pedido.slug, ref) : null;
        if (alheio)
          r = resultado(
            NAO,
            `PARAR: o estado local da loja ${pedido.slug} aponta um projeto que não é dela (${alheio}): o ${passo} nunca roda nele. Nada foi feito.`,
          );
      }
    }
    if (!r) {
      if (pedido.aplicar !== true) {
        r = await ensaio(pedido, d);
      } else {
        const liberar = await d.estado.travar(pedido.slug);
        try {
          r = await EXECUTORES[passo](pedido, d);
        } finally {
          await liberar();
        }
      }
    }
  } catch (e) {
    r = resultadoDoErro(e);
  } finally {
    leitor?.fechar();
  }
  const saida = d?.saida ?? deps.saida ?? { out: console.log };
  saida.out(`[${passo}] ${r.veredito}: ${r.mensagem}`);
  return { passo, ...r };
}

// ─── linha de comando ───────────────────────────────────────────────────────

const OPCOES_COM_VALOR = new Map([
  ["--loja", "slug"],
  ["--client-id", "clientId"],
  ["--redirect", "redirect"],
  ["--org", "org"],
  ["--nome", "nome"],
  ["--caderneta", "caderneta"],
]);
const POR_ENTRADA =
  "o código, o client_secret e o e-mail da administradora entram pela entrada padrão (cole quando o comando pedir), nunca por argumento";

/** argv sem "node" e sem o caminho do script. LANÇA ErroDoComando (sem ecoar
 * valor nenhum que não seja nome de opção saneado). */
export function lerArgumentos(argv) {
  const [passo, ...resto] = Array.isArray(argv) ? argv : [];
  if (!PASSOS.includes(passo)) {
    throw new ErroDoComando(
      `passo desconhecido: ${textoSeguro(passo)}. Os passos são: ${PASSOS.join(", ")}.`,
      { codigo: "USO" },
    );
  }
  const a = { passo, aplicar: false };
  for (let i = 0; i < resto.length; i++) {
    const t = resto[i];
    if (t === "--aplicar") {
      a.aplicar = true;
    } else if (t === "--receber") {
      a.receber = true;
    } else if (OPCOES_COM_VALOR.has(t)) {
      const campo = OPCOES_COM_VALOR.get(t);
      const v = resto[i + 1];
      if (typeof v !== "string" || v === "" || v.startsWith("--")) {
        throw new ErroDoComando(`${t} precisa de um valor.`, { codigo: "USO" });
      }
      if (Object.hasOwn(a, campo)) {
        throw new ErroDoComando(`${t} repetido.`, { codigo: "USO" });
      }
      a[campo] = v;
      i++;
    } else if (typeof t === "string" && t.startsWith("--")) {
      throw new ErroDoComando(
        `opção desconhecida: ${textoSeguro(t.split("=")[0])} (valor não impresso); ${POR_ENTRADA}.`,
        { codigo: "USO" },
      );
    } else {
      throw new ErroDoComando(
        `argumento a mais (não impresso); ${POR_ENTRADA}.`,
        { codigo: "USO" },
      );
    }
  }
  if (a.receber === true && a.passo !== "autorizar") {
    throw new ErroDoComando(
      "--receber só existe no autorizar (autorizar --receber --aplicar); a troca de dona é uma fase só (trocar-dono --loja <slug> --aplicar).",
      { codigo: "USO" },
    );
  }
  if (a.passo === "autorizar") {
    if (a.slug !== undefined) {
      throw new ErroDoComando(
        "autorizar é da org central inteira: não leva --loja.",
        { codigo: "USO" },
      );
    }
    return a;
  }
  if (typeof a.slug !== "string" || !RE_PROJETO.test(a.slug)) {
    throw new ErroDoComando(
      "--loja <slug> é obrigatório (minúsculas, dígitos e hífen, começando por letra).",
      { codigo: "USO" },
    );
  }
  if (a.org !== undefined && !RE_ORG.test(a.org)) {
    throw new ErroDoComando("--org fora do formato.", { codigo: "USO" });
  }
  if (
    a.caderneta !== undefined &&
    (!["endereco", "conferir"].includes(a.passo) ||
      !RE_CADERNETA_ATESTADA.test(a.caderneta))
  ) {
    throw new ErroDoComando(
      "--caderneta só existe no endereco e no conferir, no formato <estado>:<ref> (adormecida, ativa ou encerrada, e o project_ref de 20 letras que a caderneta mostra para a loja).",
      { codigo: "USO" },
    );
  }
  if (a.nome !== undefined && !RE_APELIDO.test(a.nome)) {
    throw new ErroDoComando(
      "--nome: até 30 caracteres, começando por letra (letras, dígitos, espaço, . _ -).",
      { codigo: "USO" },
    );
  }
  return a;
}

/** Fábrica preguiçosa de leitura de linhas da entrada padrão (colada ou por
 * pipe). Mantém um único readline/iterador por execução para não perder linhas
 * já recebidas no mesmo chunk, e fecha/desreferencia o stream em `fechar()`. A
 * pergunta vai para `eco` (stderr); a linha lida nunca é ecoada. */
export function criarLeitorDeLinhas(
  entrada = process.stdin,
  eco = process.stderr,
) {
  let rl = null;
  let iter = null;
  async function ler(pergunta) {
    if (pergunta) eco?.write?.(pergunta);
    if (rl === null) {
      entrada.ref?.();
      rl = readline.createInterface({
        input: entrada,
        terminal: false,
      });
      iter = rl[Symbol.asyncIterator]();
    }
    for (
      let proximo = await iter.next();
      !proximo.done;
      proximo = await iter.next()
    ) {
      if (String(proximo.value).trim() !== "") return proximo.value;
    }
    return "";
  }
  function fechar() {
    if (rl !== null) {
      rl.close();
      entrada.pause?.();
      entrada.unref?.();
      rl = null;
      iter = null;
    }
  }
  return { ler, fechar };
}

const CODIGO_DE_SAIDA = Object.freeze({ [SIM]: 0, [NAO]: 1, [INCERTO]: 2 });

async function principal() {
  let pedido;
  try {
    pedido = lerArgumentos(process.argv.slice(2));
  } catch (e) {
    console.error(
      e instanceof ErroDoComando ? e.message : "argumentos ilegíveis.",
    );
    console.error(
      `Uso: node scripts/frota/nova-loja.mjs autorizar [--receber] [--client-id <id> --redirect <url>] --aplicar | <${PASSOS.join("|")}> --loja <slug> [--aplicar] [--client-id <id> --redirect <url>] [--org <org>] [--nome <apelido>] [--caderneta <estado>:<ref>]`,
    );
    return 1;
  }
  const r = await executarPasso(pedido, {
    baixarFuncao: baixadorDeFuncaoPeloCli(),
    vercel: rodarVercelPeloCli(),
    sondar: (host) => sondarEndereco(host),
  });
  return CODIGO_DE_SAIDA[r.veredito] ?? 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  principal().then(
    (c) => {
      process.exitCode = c;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
