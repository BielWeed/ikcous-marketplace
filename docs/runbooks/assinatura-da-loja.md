# Assinatura da loja — quem grava e como

O card **Plano da loja** do Início do painel lê `public.assinatura_da_loja`
(linha única `id = 1`, criada pela migration
[`20261177000000_o_financeiro_da_loja_nasce.sql`](../../supabase/migrations/20261177000000_o_financeiro_da_loja_nasce.sql))
pela RPC `assinatura_da_loja_ler()`. **O app nunca grava essa tabela** —
cobrança de mensalidade não é escopo do app (AGENTS.md).

Quem grava é o **app de Gestão de Assinantes**, um projeto separado (Cloudflare
Worker + banco D1, fora deste repositório). Ele manda o plano de cada assinante à
loja pela **porta única** do banco dela (seção abaixo), protegida por uma **chave
de envio própria da loja**. **Nenhuma chave de serviço do Supabase da loja mora
nesse app** (nem cifrada): ele guarda só a chave de envio (cifrada) e a chave
pública do projeto.

## O que a loja precisa ter

1. As migrations `20261177000000` (a tabela do cartão) **e** `20261399998000` (a
   porta única) aplicadas. Sem a segunda a função não existe e o envio falha.
2. O **hash** da chave de envio instalado no banco da loja, pelo workflow
   `instalar-chave-da-loja` (seção "Como o hash da chave entra no banco de cada
   loja"). Sem o hash o teste do app dá "chave recusada" e nada é gravado.
3. O envio real liberado pelo dono: o 1º envio de toda loja é **simulado**
   (`p_simular = true`, não grava); só depois de o dono aprovar a prévia no app de
   gestão ("Está certo, ativar envio") os envios passam a gravar de verdade.

A chave de serviço da loja não entra nesse caminho: rotacioná-la (ver
[rotação de credenciais](rotacao-credenciais-supabase.md)) não para o card. O que
para o card é trocar a chave de envio sem instalar o hash novo (ver "Rotação de
chave" abaixo).

## O caminho antigo: upsert direto com a chave de serviço

Anterior à porta única, e **não é o que o app de gestão atual usa**. Segue
funcionando no banco (a migration `20261399998000` não o fecha) até uma decisão
posterior retirá-lo. A confirmar: se o hub antigo (repositório
`BielWeed/ikcous-ecosystem-suite`, pasta `gestao-de-assinantes/`) ainda grava por
aqui em alguma loja. Era um upsert
`POST /rest/v1/assinatura_da_loja?on_conflict=id` com
`Prefer: resolution=merge-duplicates`. Campos:

| coluna | significado |
|---|---|
| `plano`, `status` | nome do plano; `ativa`/`teste`/`pendente`/`atrasada`/`suspensa`/`cancelada` |
| `valor_mensal` + `ciclo` | valor **por ciclo** (com `anual`, é o valor do ano — o card mostra `/ano`) |
| `inicio_em`, `teste_ate`, `proxima_cobranca_em` | datas; `proxima_cobranca_em` nula quando cancelada |
| `recursos` | lista exibida no card |
| `gerenciar_url` | link do Mercado Pago para a lojista regularizar o cartão (ou a URL padrão do hub) |
| `suporte_whatsapp` | só dígitos, 10–15 |
| `atualizado_em` | o hub manda explícito (não há gatilho) |

## A porta única (migration 20261399998000)

O app de gestão grava o cartão por UMA porta protegida por uma **chave própria da
loja**, em vez do upsert direto com a chave de serviço (caminho antigo, acima). A
chave de serviço continua abrindo o upsert direto até uma decisão posterior
retirá-lo. Segundo o `ARQUITETURA.md` do app de gestão, a migration está aplicada
nas duas lojas reais desde 14/11/2026 (conferir no banco de cada loja, a
confirmar).

- **Tabela** `assinatura_da_loja_chave` (linha única `id = 1`): guarda só o
  **SHA-256 da chave** (64 hex minúsculos), nunca a chave. Selada: RLS ligada
  sem política e nenhum privilégio para ninguém de aplicação. Um hash vazado não
  abre a porta (a porta compara o hash do que chegou).
- **`assinatura_da_loja_definir_chave(p_hash, p_substituir default false)`**:
  só `service_role` executa (e o dono do banco). Sem `p_substituir`, recusa com
  `chave_ja_definida` (23505) se já há chave; com `p_substituir = true`, troca
  (rotação). Hash que não é 64 hex minúsculos: `hash_invalido`.
- **`assinatura_da_loja_gravar(p_chave, p_dados, p_simular default false)`**:
  `anon` e `authenticated` executam. A chave vai **sempre no corpo de um POST**
  (`/rest/v1/rpc/assinatura_da_loja_gravar`), **nunca na URL**: um GET chega a
  rodar função volátil e a URL fica em log. Quem protege isso é o chamador. O app
  de gestão chama com a **chave pública** do projeto, nunca a de serviço:
  `sb_publishable_…` só em `apikey` (sem `Bearer`); o JWT anon antigo em `apikey`
  **e** `Authorization: Bearer`.
  - Autentica ANTES de olhar `p_dados`; qualquer falha (sem chave, errada, loja
    sem chave definida) é o mesmo erro `nao_autorizado` (42501).
  - `p_dados` é um objeto com **exatamente** estas 10 chaves: `plano`, `status`,
    `ciclo`, `valor_mensal`, `inicio_em`, `teste_ate`, `proxima_cobranca_em`,
    `suporte_whatsapp`, `gerenciar_url`, `atualizado_em` (depois da 20261590000000,
    mais a opcional `pausa_em`: veja a seção abaixo). Chave a mais:
    `campo_nao_permitido`; a menos: `campo_ausente`; valor fora da regra:
    `valor_invalido` (o `DETAIL` diz o campo). `null` apaga o valor nos campos
    que a tabela aceita nulo. **`recursos` e `observacao` nunca são tocados.**
  - `valor_mensal` é número JSON (nunca texto), até 2 casas: `49.995` é recusado,
    não arredondado.
  - `atualizado_em` mais velho que o gravado: não grava e devolve
    `{gravado:false, motivo:"mais_velho"}` (corrida entre duas conexões fica
    resolvida pelo banco). Mais de 1 dia no futuro: `valor_invalido`.
  - **`p_simular = true`** mostra o que mudaria (`mudaria` com `de`/`para` e o
    `atual`) **sem gravar**; rode a simulação primeiro em cada loja nova.
  - O resultado traz o nome da loja (`loja`), para o hub conferir que falou com
    a loja certa.
- **Desfazer:** `rollback-manual-20261399998000_...sql` apaga as duas funções e a
  tabela da chave. **O hash guardado se perde** (precisa definir de novo); o
  cartão não é tocado. Com a 20261590000000 no ar, desfaça antes os dois degraus
  dela (seção abaixo): o pré-voo deste rollback recusa a porta com o corpo novo.

## A 11ª chave opcional `pausa_em` (migration 20261590000000)

A lojista que só testou e não pagou não deve ser tratada como devedora. Para o
painel mostrar "Teste encerrado" com o mesmo dia da mensagem de WhatsApp, a loja
passa a guardar **o dia em que os pedidos pela loja pausam**: a coluna
`assinatura_da_loja.pausa_em` (date, anulável, sem padrão; a linha que já existe
fica com NULL e o cartão de hoje não muda).

- **A chave na porta.** `pausa_em` é a **11ª chave, opcional**. As 10 de sempre
  continuam obrigatórias e qualquer outra chave continua `campo_nao_permitido`.
  Valor: `"AAAA-MM-DD"` de dia real, ou `null`; qualquer outra coisa
  (`infinity`, `2026-02-31`, `20261207`, texto solto) é `valor_invalido` com
  `DETAIL` `campo: pausa_em`. **Chave ausente grava NULL**: apaga o dia que estava
  guardado. Por isso o app de gestão velho (10 chaves) continua gravando, e
  sempre limpa o dia.
- **O sinal.** Para a loja antiga em teste, o app de gestão manda `pausa_em` junto
  com o sinal do teste encerrado sem pagamento: `status` `atrasada` com `teste_ate` igual a
  `proxima_cobranca_em` (o fim do teste) e `pausa_em` depois desse dia. Fora
  disso e do caso da pagante abaixo, a chave não vai no corpo. O painel só mostra o cartão "Teste encerrado"
  com o sinal completo e coerente; sinal torto cai no cartão de sempre.
- **A pagante atrasada (desde 26/11/2026, decisão "sem teste grátis").**
  `pausa_em` também chega para a lojista que entrou pagando e atrasou a
  mensalidade: `status` `atrasada`, `teste_ate` **nulo** e `pausa_em` depois de
  `proxima_cobranca_em` (o vencimento + 11 dias corridos, empurrado enquanto cair
  em sexta, sábado, domingo, feriado nacional ou véspera; a conta é do app de
  gestão). O painel troca "Atrasada" por **"Mensalidade em aberto"** com o mesmo
  prazo da mensagem de WhatsApp (`avisoDaMensalidadeEmAberto`, em
  `src/lib/crm.ts`). Savy e IKCOUS nunca recebem o dia: sem `pausa_em` o cartão
  continua "Atrasada" com "Regularize". Com `teste_ate` preenchido vale o "Teste
  encerrado" de cima. **A porta e a migration 20261590000000 NÃO mudam**: a chave,
  o tipo e o recuo são os mesmos. O `COMMENT` da coluna ainda diz que ela "só vem
  com o sinal do teste encerrado"; isso ficou desatualizado, e quem manda é esta
  seção.
- **O recuo (qualquer ordem de publicação é segura).** A porta de uma loja ainda
  sem a migration recusa o corpo novo com HTTP 400 e
  `{code: "22023", message: "campo_nao_permitido", details: "campo: pausa_em"}`,
  sem gravar nada. Ao ver exatamente esse erro, o app de gestão **reenvia uma
  vez** o mesmo corpo sem `pausa_em`; a loja fica com o cartão de hoje até o
  banco dela migrar. Qualquer outro erro continua sendo erro.
- **Ordem de publicação recomendada:** 1) o painel; 2) a migration no banco de
  CADA loja (195b antes, 195a depois); 3) o app de gestão. As outras ordens
  também funcionam por causa do recuo.
- **Desfazer, em dois degraus:**
  1. `rollback-manual-20261590000000_a_loja_guarda_o_dia_da_pausa_do_teste.sql`
     devolve a porta da 20261399998000 byte a byte (md5 `565f82cb…`) e
     **mantém** a coluna com os dias guardados. A porta velha não lê nem grava a
     coluna; o app de gestão novo volta a usar o recuo.
  2. `rollback-manual-destrutivo-20261590000000_a_loja_guarda_o_dia_da_pausa_do_teste.sql`,
     **só com o dono** e só depois do 1): apaga a coluna. Exige
     `SET LOCAL app.confirmo_apagar_pausa_em = 'APAGAR'` na mesma transação e
     recusa se alguma função ainda citar `pausa_em`. Os dias guardados se perdem
     (o app de gestão os regrava se a migration voltar). Só é preciso para
     reaplicar a 20261399998000.
- **Conferir:** consulta 195a (depois; 6 itens) e 195b (antes; 4 itens). A 150c
  aceita o corpo novo da porta como sucessor.

## A segunda porta: a gestão lê o relógio da privacidade (migration 20261705000000)

A **mesma chave própria da loja** (o mesmo hash em `assinatura_da_loja_chave`) abre uma
segunda porta, **só de leitura**: há quantos dias o pedido de privacidade da cliente
(excluir a conta, corrigir o e-mail) **aberto mais antigo** espera. O número **não** sai
por `saude_da_loja()` de propósito: aquela leitura é pública (a chave pública vai dentro
do site de toda loja) e qualquer um listaria as lojas atrasadas com a LGPD.

- **Função:** `public.privacidade_da_loja_para_a_gestao(p_chave text) returns jsonb`.
  `anon` e `authenticated` executam (a gestão chama com a chave pública), mas **sem a
  chave da loja ela recusa**: `nao_autorizado` (42501), o mesmo erro para chave
  ausente, vazia, errada ou loja sem chave instalada. `service_role` e `PUBLIC` não
  executam. A autenticação é a mesma de `assinatura_da_loja_gravar` e vem **antes** de
  qualquer leitura de pedido.
- **Como chamar (1x por dia por loja):** `POST <url da loja>/rest/v1/rpc/privacidade_da_loja_para_a_gestao`,
  com os mesmos cabeçalhos da porta do plano (`apikey` e, se for o JWT antigo,
  `Authorization: Bearer`; `Content-Type: application/json`) e o corpo
  `{"p_chave": "<a chave de envio da loja>"}`. **Sempre POST, nunca GET:** a chave não
  pode ir na URL.
- **Resposta 200:** `{"dias_do_mais_antigo": 3}` (inteiro, dias **completos**) ou
  `{"dias_do_mais_antigo": null}` (nenhum pedido aberto; **nunca 0**: 0 é "pedido de hoje").
  Pedido com data no futuro conta 0. Só isso: **nenhuma contagem, id, nome, e-mail ou
  tipo do pedido.** Pedido atendido ou recusado não conta.
- **Recusa:** HTTP 401 ou 403 (o PostgREST escolhe pelo papel) com `code: "42501"` e
  `message: "nao_autorizado"`. Leia o `code` do corpo, não o status.
- **Loja sem a migration:** função inexistente (HTTP 404, `PGRST202`). Tanto isso quanto
  `nao_autorizado` significam **"não sei"**, nunca alarme: o app de gestão só alarma
  com um número lido.
- **Quem decide o que é "atrasado" é a gestão.** O número é a idade do pedido; a tela da
  loja promete resposta em até 15 dias (`PRAZO_DE_RESPOSTA_EM_DIAS`, em
  `src/config/textos-de-privacidade.ts`). Sobre a lei: o art. 19, II da LGPD fixa 15
  dias para a declaração completa sobre os dados do titular; para **excluir** ou
  **corrigir** (art. 18) a lei remete o prazo a regulamento (art. 18, par. 5). O que vale
  na prática é a promessa da tela da loja.
- **Rotação de chave:** a chave nova abre as DUAS portas (a antiga deixa de abrir as duas
  no mesmo instante).
- **Desfazer:** `rollback-manual-20261705000000_...sql` tira só essa função (não toca a
  chave nem os pedidos). **Desfaça-a antes** de desfazer a 20261399998000: o rollback
  dela apaga a tabela da chave e a porta nova passaria a dar erro de tabela ausente em
  vez de `nao_autorizado`.
- **Conferir:** consulta 254a (depois; 6 itens) e 254b (antes; 6 itens). Prova de
  comportamento: `tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs`.

## Como o hash da chave entra no banco de cada loja

O hash é **por loja**, então não cabe em migration (a mesma lista de arquivos vai
para qualquer loja e o ledger recusa reaplicar), e nem `aplicar-migrations.yml` nem
`conferir-banco-da-loja.yml` aceitam SQL com parâmetro. O caminho é o workflow
[`instalar-chave-da-loja.yml`](../../.github/workflows/instalar-chave-da-loja.yml)
(`workflow_dispatch`, script
[`instalar-chave-da-loja.cjs`](../../scripts/publicacao/instalar-chave-da-loja.cjs),
teste `tests/ci_instalar_chave_da_loja_test.ts`). **A chave em texto puro nunca passa
por ele**: o app de gestão gera a chave dentro dele e mostra só o **hash**
(SHA-256, 64 hex minúsculos); é esse hash que se cola.

**Estado em 14/11/2026:** o workflow ainda não foi disparado nenhuma vez; o primeiro
uso é o ensaio em `ikcous-publicada`, antes da Savy.

**Pré-condição:** a migration `20261399998000` já aplicada na loja (sem ela a função
não existe e o run falha na leitura prévia, sem gravar nada).

**Entradas:**

| entrada | o que é |
|---|---|
| `projeto` | a chave de uma loja **assinante** de [`scripts/frota/lojas.json`](../../scripts/frota/lojas.json): `ikcous-publicada` (a CAF), `savy` ou uma `vitrine-*`. Loja fora do cadastro e os alvos legados `loja` e `sandbox` são recusados antes de qualquer segredo |
| `hash` | só o hash, 64 hex **minúsculos** (maiúscula, espaço ou quebra de linha são recusados antes de qualquer rede; o valor, certo ou errado, é mascarado no log antes da validação e a mensagem de recusa não o repete) |
| `substituir` | desmarcado (padrão): recusa se já há chave. Marcado: **rotação** (troca a chave que já existe) |
| `expected_sha` | o SHA completo (40 hex) do commit do run, como nos outros workflows de loja real |

**Rodar** (uma loja por vez; o 2º pedido na mesma loja espera a vez, não cancela o
primeiro):

```powershell
gh workflow run instalar-chave-da-loja.yml --repo BielWeed/ikcous-marketplace --ref <ramo> -f projeto=savy -f hash=<64 hex minúsculos> -f expected_sha=<SHA completo do topo do ramo>
```

Rotação: acrescente `-f substituir=true`. O título do run é `instalar chave em
<projeto> (nova|rotacao)` (o hash não entra no título).

**O que o run faz, em ordem** (só o passo 3 grava):

1. valida projeto, `expected_sha` e hash antes do checkout e de qualquer segredo;
2. lê se já existe chave (só para o veredito dizer a verdade);
3. executa exatamente `select public.assinatura_da_loja_definir_chave('<hash>', <true|false>)`;
4. confere por leitura: a tabela tem exatamente 1 linha e o hash guardado é o enviado
   (só um booleano volta). O hash **não** passa por `env:` (o GitHub imprime esse bloco
   no log de cada passo): vem do arquivo do evento, é **mascarado** (`::add-mask::`,
   aparece como `***` no log) antes mesmo da validação, e o resumo do run mostra só os 8
   primeiros caracteres.

O run termina com
`VEREDITO-INSTALAR-CHAVE projeto=<x> sha=<y> definida=<true|false> substituiu=<true|false>`:
`definida=true` só quando a conferência bateu; `definida=false` quando o banco recusou
por já haver chave (nada mudou); `substituiu=true` só se havia chave antes **e** o
pedido foi de substituição. Sem essa linha o run falhou — leia a mensagem.

**Se algo sair diferente:**

- **"já existe chave nesta loja: use substituir=true para rotacionar"**: a loja já tem
  hash. Se o objetivo é trocar a chave, rode de novo com `substituir=true`; se não, não
  faça nada (nada foi alterado).
- **"sem acesso legítimo … bloqueio concreto"** (401/403): o segredo da loja
  (o que o cadastro nomeia em `segredoDoToken`: `SUPABASE_ACCESS_TOKEN_IKCOUS`,
  `SUPABASE_ACCESS_TOKEN_SAVY` ou, nas `vitrine-*`, `SUPABASE_ACCESS_TOKEN_LOJAS`) não vale
  ou falta; o run para sem tentar outro. Nada foi gravado.
- **"ESTADO DESCONHECIDO"** (rede, timeout, 5xx na gravação, ou a conferência não
  pôde ser lida): o banco pode ter gravado. Repetir com `substituir=true` é seguro
  (a mesma gravação; só `criada_em` é renovada). Não repita sem `substituir`: se a
  primeira já tinha gravado, ela recusa e confunde.
- **"a conferência por leitura não confirmou o hash"**: outro hash ficou gravado (ou
  alguém gravou ao mesmo tempo). Confira no SQL Editor da loja o `chave_hash` e rode de
  novo com `substituir=true`.

**Rotação de chave** (a antiga **deixa de abrir a porta no mesmo instante** em que o
hash novo é gravado): no app de gestão, "Lojas" > "Gerar nova chave" (a chave antiga
deixa de valer para o Worker na hora), copie o hash novo e instale aqui com
`substituir=true`. Entre uma coisa e outra os envios daquela loja falham com "chave
recusada" (o cartão já gravado fica como estava) — faça as duas coisas juntas. A loja
volta ao envio simulado e pede nova aprovação do dono antes de gravar de novo.

**Limites assumidos:** a gravação é uma instrução só (atômica); as três consultas são
requisições separadas, então a leitura prévia pode ficar velha se duas pessoas
instalarem na mesma loja ao mesmo tempo (a fila por loja serializa os runs desta
Action, não alguém que grave por outro caminho). O hash não abre a porta, mas o campo
`hash` aparece no painel do run; se colar o valor errado, apague o run.

## Conferir na loja

No SQL Editor do projeto da loja: `SELECT * FROM public.assinatura_da_loja;`
— `atualizado_em` mostra a última sincronização. Se estiver velho, o app de gestão
avisa no topo só depois de 6 dias sem envio real de uma loja ativa: quando nada
mudou, ele reenvia o cartão a cada 5 dias, então 5 dias sem envio é normal e o aviso
vem no dia seguinte a esse limite. Em
"Lojas" a frase da loja diz o motivo (por exemplo "chave recusada").
