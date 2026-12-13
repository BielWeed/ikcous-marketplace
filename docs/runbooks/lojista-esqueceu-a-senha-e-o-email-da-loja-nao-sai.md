# A lojista esqueceu a senha e o e-mail da loja não sai — redefinir pelo painel do Supabase

> Escrito em 02/12/2026, depois do #2411, que mudou a mensagem do "Esqueceu a senha?" no login do
> painel. Quando o e-mail da loja não sai, a lojista lê "avise quem cuida do app para redefinir a
> sua senha" (frases em [`falha-de-envio-de-email.ts`](../../src/lib/falha-de-envio-de-email.ts)).
> Quem cuida do app é o dono, e este é o roteiro dele. Os nomes das telas e dos botões do painel
> do Supabase vêm da documentação e do código aberto do painel, lidos em 02/12/2026. **Ninguém
> abriu o painel de uma loja real para escrever isto** (lista do que ficou sem ver no fim). Onde a
> tela puder estar diferente, o roteiro diz "conferir na tela".

## A resposta curta

- **O painel do Supabase tem um botão que manda o e-mail de recuperação: "Send password
  recovery".** Ele usa o mesmo caminho de e-mail da loja. Se o e-mail da loja não sai, ele
  também falha.
- **O painel NÃO tem botão para você digitar uma senha nova numa conta que já existe.** A
  documentação oficial do Supabase só mostra a troca de senha por API (`auth.admin.updateUserById`,
  que exige a chave de serviço da loja). O caminho por SQL, direto no banco, é de comunidade e
  não está na documentação. **Você não faz nenhum dos dois.**
- **Então são dois caminhos:** (1) tentar o "Send password recovery", que é o de menor risco;
  (2) se ele falhar, usar o comando `redefinir-dona` nas lojas novas abertas pelo `nova-loja.mjs`
  (gera senha provisória só na sua tela, uma vez; ainda não testado ao vivo em loja real), ou
  **pedir ao programador (Claude)** para IKCOUS e Savy: veja o
  [Passo 5](#passo-5--se-o-painel-deu-erro-redefinir-dona-em-loja-nova-ou-pedir-ao-programador).

## Quando usar

A lojista tentou "Esqueceu a senha?" no login do painel e viu uma destas frases:

- "Esta loja não está conseguindo enviar e-mails agora, então o link para criar uma nova senha
  não saiu. Avise quem cuida do app para redefinir a sua senha."
- "O e-mail da sua loja não conseguiu enviar o link para criar uma nova senha agora. Pode ser
  passageiro: tente de novo mais tarde. Se continuar, avise quem cuida do app para redefinir a sua
  senha." (se ela já tentou de novo mais tarde e continua, siga este roteiro)

Se o e-mail da loja funciona e ela só não olhou a caixa de entrada, **não é este roteiro**: peça
que ela olhe o Spam e tente de novo. Se ela quer **trocar o e-mail da conta** ou **trocar de dona**,
também não é este: é pedido por escrito, de [ligar-loja-nova.md](ligar-loja-nova.md) (seção "De quem
é a loja").

## Antes de começar, tenha à mão

- O **nome da loja**. O cadastro [`scripts/frota/lojas.json`](../../scripts/frota/lojas.json)
  tem 4 entradas, mas só duas são lojas de verdade:
  - **IKCOUS** = a entrada `ikcous-publicada`. O ref dela começa com `cafkrm`.
  - **Savy** = a entrada `savy`. O ref dela começa com `gnjsru`.
  - `loja` e `sandbox` são alvos de teste antigos: **ignore-as**. (A `loja` usa o mesmo ref da
    IKCOUS no cadastro; quem pede senha é sempre de uma loja real, escrita como IKCOUS ou Savy.)
- O **e-mail da conta da lojista**, como ela escreveu no pedido. Não cole em lugar nenhum além do
  campo de busca do painel.
- A sua conta do Supabase (a do dono) aberta no Chrome.
- Faça **uma loja por vez**.

---

## Passo 1 — Confirmar que quem pede é a dona da loja

Antes de mexer em qualquer coisa, **confirme a identidade por um canal que ela já usa com você**
(o WhatsApp ou o telefone de sempre, o mesmo contato do contrato). Não confirme respondendo a
própria mensagem do pedido se ele chegou por um número ou e-mail que você nunca viu.

- **Deu certo se:** você falou com ela pelo canal de sempre e ela confirmou que pediu.
- **Se aparecer diferente** (você não consegue falar com ela pelo canal de sempre, ou a pessoa
  que pediu não é a dona da conta): **pare**. Não redefina nada. Quem pede a senha de uma conta
  é quem é dona dela; senha de conta alheia a outra pessoa não se entrega.

## Passo 2 — Abrir o projeto da loja certa

Cada loja tem o **próprio** projeto no Supabase, com os próprios logins. Redefinir na loja errada
não ajuda a lojista e mexe na conta de outra pessoa.

**Tela 1. Abrir o projeto da loja.**
1. No Chrome, entre em `supabase.com/dashboard`.
2. Abra a organização **"IKCOUS Lojas"** e clique no projeto **daquela loja**. A Savy pode ainda
   estar na organização própria dela, conforme a transferência de
   [org-central-supabase.md](org-central-supabase.md) já tenha acontecido: se não achar o projeto
   numa, olhe na outra.
   - **Vai aparecer:** o painel do projeto, com o nome no alto e um menu na esquerda.
   - **Deu certo se:** o projeto é o da loja certa. **Os projetos têm nomes iguais** ("BielWeed's
     Project"): confira pelo **ref**, as 20 letras no endereço da página (`.../project/<ref>/...`),
     comparando com o `ref` da loja em [`lojas.json`](../../scripts/frota/lojas.json).
   - **Se aparecer diferente: pare.** O projeto não está na sua lista (falta acesso); há dois
     projetos e você não tem certeza de qual é a loja; ou aparece um chamado **`ikcous-loja`**,
     que é o antigo e não se usa.

## Passo 3 — Achar a conta da lojista

**Tela 2. Abrir a lista de usuários.**
1. No menu da esquerda, clique em **Authentication**.
2. Na página que abrir, clique em **Users**.
   - **Vai aparecer:** a lista de contas da loja, com uma caixa de busca no alto.
   - **Se aparecer diferente:** o menu pode mostrar só ícones. Passe o mouse neles ou abra o
     menu para ver os nomes. Não achou **Authentication > Users**: **pare** e avise "Tela 2".
3. Na caixa de busca, digite o **e-mail da lojista** e tecle Enter.
   - **Vai aparecer:** **uma** linha com esse e-mail.
   - **Deu certo se:** é uma linha só, e o e-mail é o dela.
   - **Se aparecer diferente:** nenhuma linha = o e-mail está escrito diferente na conta (peça
     que ela confirme com qual e-mail entra) ou é a loja errada (volte à Tela 1). Mais de uma
     linha: **pare**, não escolha uma delas.
4. Clique na linha.
   - **Vai aparecer:** um painel lateral à direita, com as abas **Overview**, **Raw JSON** (e
     **Logs**, se a loja tiver). A aba **Overview** abre sozinha.

> NÃO VERIFICADO EM LOJA REAL: os nomes **Authentication**, **Users** e as abas. A busca pelo
> e-mail e o painel lateral vêm do código do painel, não de uma tela vista.

## Passo 4 — Tentar o "Send password recovery" (o caminho de menor risco)

Ele não muda a senha de ninguém: só **manda à lojista o link** para ela mesma escolher uma senha
nova. Você nunca vê nem sabe a senha. Se o e-mail da loja estiver passando mal, é aqui que se
descobre.

**Antes de apertar:** avise a lojista (pelo canal do Passo 1) que o e-mail vai chegar e que o
link **vale por pouco tempo (em geral 1 hora)**. Peça que ela já esteja com a caixa de entrada
aberta. A mensagem verde do painel diz o tempo exato.

**Tela 3. Mandar o e-mail de recuperação.**
1. No painel lateral, na aba **Overview**, ache a linha **"Reset password"** (descrição: "Send a
   password recovery email to the user").
   - **Cuidado:** mais abaixo, na mesma aba **Overview**, há um botão vermelho **"Delete user"**.
     **Não clique nele.** Apagar a conta não se desfaz e a lojista perde o cargo na loja.
2. Clique no botão **"Send password recovery"**.
   - **Vai aparecer, se deu certo:** uma mensagem verde, "Sent password recovery to" com o e-mail
     dela, e o botão passa a dizer "Password recovery sent" com "The link in the email is valid
     for ...".
   - **Vai aparecer, se deu errado:** uma mensagem vermelha, "Failed to send password recovery:"
     seguida do motivo.
3. Peça à lojista que **abra o e-mail e clique no link** (olhar o **Spam** também).
   - **Vai aparecer, para ela:** a tela do app para **escolher a nova senha**. Ela escolhe uma só
     dela e entra.

**Como saber que deu certo:** a lojista **entra no painel com a senha nova**. A mensagem verde
sozinha só diz que o Supabase aceitou o pedido; quem confirma a chegada é ela.

**Se aparecer diferente:**

| O que apareceu | O que quer dizer | O que fazer |
|---|---|---|
| Vermelho com "Failed to send password recovery: Unexpected status code returned from hook..." (também "Service currently unavailable due to hook", ou o código `hook_timeout`) | **O mais provável.** O gancho que manda o e-mail pelo Gmail da loja falhou ou demorou (o Gmail da loja não está ligado, a senha de app foi cancelada ou o Google recusou) | Vá ao **Passo 5** e **anote o texto exato** do vermelho (sem o e-mail dela) para dizer ao programador |
| Vermelho com "Error sending recovery email" ou parecido | O e-mail da loja não sai (o motivo de a lojista ter te chamado) | Vá ao **Passo 5** |
| Vermelho com "Email address not authorized" (texto da documentação) ou `Email address "<e-mail>" cannot be used as it is not authorized` (texto que o Auth devolve) | A loja ainda usa o envio padrão do Supabase, que só entrega a quem é da equipe da organização | Vá ao **Passo 5** |
| Vermelho com "rate limit" ou "too many" | Muitos pedidos seguidos (o envio padrão limita a 2 por hora) | Espere e tente de novo; se não passar, **Passo 5** |
| Vermelho com "For security purposes, you can only request this after N seconds" | O Supabase só deixa pedir de novo depois de N segundos | Espere os N segundos que a mensagem diz e tente de novo (Tela 3) |
| Verde, mas ela não recebe | O e-mail sai mas não chega (Spam, caixa cheia, e-mail da conta diferente do que ela olha) | Peça que olhe o Spam e confirme com qual e-mail entra. Não mande de novo mais de duas vezes; depois, **Passo 5** |
| Ela clica no link e vê "link expirado" ou volta ao login | O link venceu ou já foi aberto uma vez (alguns programas de e-mail abrem o link antes dela) | Mande outro (Tela 3) e peça que ela clique logo |
| Não existe a linha "Reset password" nem o botão | A conta não tem e-mail (é só de telefone) ou o painel mudou de nome | **Pare** e avise "Tela 3"; confira na tela |
| Qualquer outro texto vermelho | Um erro que este roteiro não previu | Vá ao **Passo 5** e **anote o texto** do vermelho (sem o e-mail dela) |

> NÃO VERIFICADO EM LOJA REAL: o texto exato das mensagens (vêm do código do painel) e o que a
> lojista vê ao clicar no link **mandado pelo painel** (o do próprio app foi medido; este vai
> pelo mesmo endereço da loja, mas não foi aberto de verdade).

## Passo 5 — Se o painel deu erro: `redefinir-dona` em loja nova, ou pedir ao programador

### 5A — Lojas novas abertas pelo `nova-loja.mjs` (fora de IKCOUS e Savy)

> ⚠ NÃO VERIFICADO EM LOJA REAL (provado só em testes offline em `tests/frota_redefinir_dona_test.ts`):
> depende da autorização OAuth da organização com o escopo `secrets:read` (ensaio M1), igual ao `criar-dona`.

Existe o comando irmão do `criar-dona`: [`scripts/frota/redefinir-dona.mjs`](../../scripts/frota/redefinir-dona.mjs),
também ligado como passo do [`nova-loja.mjs`](../../scripts/frota/nova-loja.mjs). Ele **nunca apaga
a conta** (só troca a senha por `PUT` no Auth da loja) e pode ser repetido se a lojista perder a nova
senha provisória.

1. Primeiro rode o **ensaio** (sem `--aplicar`, não acessa cofre nem internet e não altera nada):

```powershell
node scripts/frota/nova-loja.mjs redefinir-dona --loja <slug>
```

2. Depois rode com `--aplicar` **direto num terminal interativo** (sem `|`, `>` nem `2>`, senão o
   comando recusa antes de pedir o e-mail):

```powershell
node scripts/frota/nova-loja.mjs redefinir-dona --loja <slug> --aplicar
```

*(Também funciona pelo script direto: `node scripts/frota/redefinir-dona.mjs --loja <slug> --aplicar`.)*

- **O que ele faz:** pede o e-mail da dona **duas vezes** pela entrada (nunca na linha de comando),
  confere só-leitura que a conta é única, confirmada, não apagada, não banida e (se `dono_da_loja`
  já tiver registro) é a própria dona da loja; lê `hook_send_email_enabled` só para te avisar na
  mensagem se o gancho está desligado ou ligado falhando; gera uma senha provisória forte, aplica
  pelo Auth Admin (`PUT`, jamais `DELETE`), confirma por releitura que o hash da senha mudou e
  mostra **duas mensagens prontas** do WhatsApp **uma vez só na sua tela**: a primeira com o
  endereço da loja, o e-mail e como trocar a senha; a segunda é **só a senha**.
- **Se der `INCERTO`:** nenhuma senha é mostrada (ou a tela falhou depois da troca) e a conta
  **não** é apagada. Basta abrir um terminal limpo e rodar `redefinir-dona` de novo.
- **Depois de copiar** as duas mensagens e mandar, uma de cada vez, em conversa direta para ela, limpe a tela (`cls`)
  e siga para o **Passo 6**.

### 5B — IKCOUS e Savy (ou se o comando recusar)

Por proteção, o `redefinir-dona` **recusa** as lojas que já vendem (`ikcous-publicada`, `savy`) e os
alvos legados (`loja`, `sandbox`). Para IKCOUS ou Savy — ou se o comando recusar/der erro inesperado
numa loja nova — diga ao programador:

> "A lojista da loja (nome da loja) esqueceu a senha. O e-mail da loja não sai e o 'Send
> password recovery' do painel deu erro. Quero redefinir a senha dela mostrando a senha provisória só
> na minha tela. Já confirmei a identidade dela pelo canal de sempre. O texto vermelho do painel foi:
> (cole o texto exato)."

**Não escreva a senha nem o e-mail dela nessa mensagem para o programador.** Se o texto vermelho
trouxer o e-mail dela, troque-o por `<e-mail>` antes de colar.

Enquanto não for resolvido pelo comando ou pelo programador, **a lojista fica sem entrar no painel**,
e isso é melhor que os atalhos abaixo.

**Por que não há atalho que você mesmo faça:**

- **Digitar uma senha nova no painel:** não existe esse campo (conferido em 02/12/2026).
- **Apagar a conta e criar de novo (o menu "Add user" do painel, conferir o nome na tela):**
  **não faça.**
  A conta nova nasce com outro número interno, perde o cargo de administradora e o vínculo
  de dona, e os pedidos antigos apontam para a conta velha. Só vale numa loja nova **sem
  nenhuma venda**, como em [ligar-loja-nova.md](ligar-loja-nova.md).
- **Mexer na senha por SQL no editor do painel:** existe na comunidade (hash da senha direto
  em `auth.users`), mas passa por cima do Supabase Auth, deixa o texto da senha no editor, e só o
  programador deve decidir isso, com o seu "pode". Não é caminho do dono.

**Em paralelo** (para a lojista não depender disto de novo): quando ela voltar a entrar, ela
deve configurar o **Gmail da loja** em Painel > Ajustes > Minha loja > E-mail da loja
([email-da-loja-no-painel.md](email-da-loja-no-painel.md)). Sem ele, o "Esqueceu a senha?"
continua falhando.

## Passo 6 — Pedir que ela troque a senha no primeiro acesso

- **Se ela usou o link do Passo 4:** a senha que ela escolheu já é só dela. Não há mais nada a
  trocar.
- **Se ela entrou com uma senha provisória** (Passo 5): peça que troque **na hora**, em
  **Perfil** (aba de baixo) > **Segurança e conta** > aba **Segurança** > **Nova senha** >
  **Atualizar Senha**, e que avise "troquei" (o mesmo caminho da Parte A de
  [ligar-loja-nova.md](ligar-loja-nova.md)).
  - **Deu certo se:** ela sai e entra de novo com a senha que escolheu.
  - **Se aparecer diferente** (a lojista não acha a aba, ou o app recusa a senha): peça que
    mande um print da **tela**, sem a senha à vista.

## O que NUNCA fazer

- **Nunca peça a senha atual ou a nova à lojista**, nem por mensagem. Quem a escolhe é ela.
- **Nunca mande senha provisória por e-mail, em grupo de WhatsApp ou em mensagem que fique
  guardada para várias pessoas.** Só em **conversa direta** com ela, e ela troca na hora.
- **Nunca guarde senha** em arquivo, bloco de notas, planilha, print, no repositório nem num
  bilhete. A provisória só existe na sua tela uma vez.
- **Nunca apague a conta** para "começar de novo" (Passo 5).
- **Nunca redefina sem o Passo 1.** Quem tem a senha de uma loja mexe no dinheiro dela.
- **Nunca cole e-mail ou senha de lojista na conversa com um agente** nem em pedido de ajuda.
  Diga só "a lojista da loja X".

## Como desfazer

- **O e-mail de recuperação não se desfaz**, mas não altera nada até a lojista abrir o link: se
  foi mandado por engano, ela só não o usa (ele vence sozinho).
- **A senha que a lojista escolheu** é dela. Se ela se arrepender, é um novo "Esqueceu a
  senha?" dela mesma, ou este roteiro de novo.
- **A conta apagada não volta.** Por isso o Passo 5 proíbe apagar.

---

## O que este roteiro não verificou (02/12/2026)

- **Nenhuma tela real.** Não foi aberto o painel de loja alguma: os nomes (**Authentication >
  Users**, **Overview**, "Reset password", "Send password recovery", "Password recovery sent")
  vêm do código aberto do painel (`apps/studio`, ramo principal, lido em 02/12/2026) e da
  documentação. O painel muda sem aviso; se uma tela estiver diferente, vale a tela, e este arquivo
  deve ser corrigido.
- **Não foi mandado nenhum e-mail de recuperação** em loja real, nem se viu a lojista abrir o link
  e cair na tela de nova senha. O app reconhece o link (`type=recovery` no endereço) pelo
  `AuthContext`, mas o link que **o painel** manda nunca foi aberto.
- **O que acontece com o e-mail do painel quando a loja usa o envio próprio** (o Gmail da loja
  pelo gancho de envio) não foi medido. O texto assume que ele passa pelo mesmo caminho do
  "Esqueceu a senha?" do app.
- **O comando `redefinir-dona` do Passo 5A não foi executado ao vivo em loja real.** Ele existe em
  [`scripts/frota/redefinir-dona.mjs`](../../scripts/frota/redefinir-dona.mjs) (também ligado em
  [`nova-loja.mjs`](../../scripts/frota/nova-loja.mjs)) com testes automatizados offline em
  [`tests/frota_redefinir_dona_test.ts`](../../tests/frota_redefinir_dona_test.ts), mas ainda
  aguarda validação ao vivo em loja de teste; por proteção, ele recusa `ikcous-publicada` e `savy`.
