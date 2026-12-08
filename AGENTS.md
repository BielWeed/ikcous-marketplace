# IKCOUS Marketplace — Manual do agente

> **Fonte única de instruções deste repositório — lida pelo Claude Code (via [CLAUDE.md](CLAUDE.md))
> e pelo Codex (por convenção do `AGENTS.md`). Desde 14/10/2026 a equipe é Claude + Codex; o
> ZCode/GLM saiu por ordem do dono (era "ZCode-only", Missão 05, 02/09/2026).**
> O [CLAUDE.md](CLAUDE.md) é só um aviso apontando para cá. Regras GLOBAIS de comportamento
> (custo zero, travas, paralelismo, revisão por risco) moram em `~/.claude/CLAUDE.md` (Claude) e
> `~/.codex/AGENTS.md` (Codex) — este arquivo declara apenas o **terreno daqui**. Onde abaixo
> aparece "ZCode", é histórico: vale o equivalente da ferramenta em uso. O conteúdo de ferramentas Cursor/Antigravity
> que existia aqui foi removido nessa reescrita; a cópia `.cursorrules`, que ficou
> DESATUALIZADA, foi removida em 12/09/2026 (decisão do dono).

---

## 🔴 ESCOPO — leia antes de qualquer coisa, inclusive antes de perguntar

**Aqui se desenvolve o APP. Só o app.** Cliente, lojista, teste grátis, assinatura,
cobrança de mensalidade, clonagem/entrega de loja e banco de cliente são de OUTRO
projeto. A regra prática, sem exceção:

> **Quem sente a falta disso hoje, na loja do Gabriel?** Se a resposta for "ninguém —
> quem sente é quem clona, entrega, cobra ou gerencia lojista", o trabalho é do outro
> workspace, **mesmo que o defeito esteja em arquivo deste repositório**.

- Reescrever a justificativa não muda o dono do trabalho; sessão par não é o Gabriel.
- Ao montar prompt de subagente, plano ou decisão: se aparecer nome de loja, cliente,
  assinatura ou clone como *justificativa*, apagar e refazer.
- O rumo: *"tudo deve ser desenvolvido como se esse app fosse para funcionar de
  verdade em uma loja"* — nada de recurso desligado por conveniência.

## Papéis (posturas de trabalho)

1. **Coordenação & Arquitetura PWA** — tarefas complexas, arquitetura offline-first e de
   Service Worker, deploy e logs.
2. **Frontend & PWA** — React 19, TypeScript, Tailwind; manifesto, service worker e
   caching; verificação local antes de promover mudança.
3. **Banco & Supabase** — tabelas, migrations, auditoria de RLS, RPC/triggers com a
   permissão correta; tipos TypeScript regenerados quando o schema muda.
4. **QA & Automação** — fluxos críticos (carrinho, cupom, checkout, Q&A) em múltiplos
   cenários de rede; responsivo e offline.
5. **Qualidade & Segurança** — roda a verificação e **não aceita o "passou" de quem
   escreveu**; audita contra vulnerabilidade conhecida (`SECURITY_REPORT.md`); variável
   de ambiente crítica nunca exposta; concorrência e integridade.

## Domínio do negócio — entidades, dinheiro e papéis

**Papéis (RLS).** O papel mora em `profiles.role` (CHECK: `admin | gerente | vendedor |
customer`) — **lojista = staff** (`admin` manda: `is_admin()`, SECURITY DEFINER, é a porta
do painel; o front espelha via RPC com cache). **Quem muda cargo:** só `definir_cargo()`
(20261383), e só o **dono da loja** — linha única em `dono_da_loja`, cadastrada à mão
(comando no cabeçalho da migration), conferida no banco e nunca no JWT; o gatilho
`tr_papel_so_pelo_definir_cargo` barra UPDATE direto em `profiles.role`; `cargo_log` registra. O dono
também precisa ser admin atual nas duas fontes para a função agir. Apagar a conta do dono fica bloqueado
(`ON DELETE RESTRICT`) até trocar o dono: `DELETE FROM public.dono_da_loja` e novo `INSERT`.
`public_profiles` é a projeção pública.
RLS de pedidos: `auth.uid() = user_id` — **convidado não vê pedido nenhum sem OTP**.

**Entidades (38 tabelas vivas).** Catálogo: categorias → produtos → product_variants;
banners; perguntas/respostas; reviews (voto útil com memória no servidor — tabela
`review_votes`, `UNIQUE (review_id, user_id)`: a deduplicação mora na constraint,
não no cliente; `increment_helpful` foi reescrita em cima dela); favoritos. Compra: carrinho →
`marketplace_orders` (status: pending|processing|shipping|delivered|cancelled|new) →
itens (snapshot de preço) + histórico de status + payment_history (registro **manual**
do lojista: recebido|desfeito). Pessoas: profiles, public_profiles, user_addresses.
Loja: store_config (identidade, frete, flags), app_settings, credenciais de frete,
cache/logs de cotação, analytics_events, push_subscriptions(+log), otp_verifications;
`visitas_por_dia` (entradas da loja por dia e canal, tabela nova da 20261399000000, fora da
contagem acima): **só por RPC** — `contar_entrada` (a única porta do visitante) e `crm_visitas`
(admin atual); nenhum privilégio de tabela para anon, authenticated nem service_role.
`contar_entrada` liga o commit assíncrono (`set_config(..., true)`) até o fim da TRANSAÇÃO: chame-a
sozinha (como o porteiro faz), nunca dentro de outra transação que grave dinheiro.
Auditoria: `vor_receipts` (recibos de operação com hash SHA-256 encadeado:
`proof_hash`/`previous_hash` — consumida por `src/hooks/useVOR.ts`);
`marketplace_ai_state` é órfã (estado genérico por componente, sem uso vivo no front).
Painel, cartão e devoluções (26/09/2026, PR #666 — **+10 tabelas quando as migrations
`20261175`–`20261178` forem aplicadas**):
- Devoluções: `devolucoes`, `devolucao_itens`, `devolucao_eventos`, `politica_devolucao` e o
  bucket PRIVADO `devolucoes` (foto só na pasta `<uid>/` do cliente; lê o dono e o admin).
  Ninguém escreve por PostgREST — só pelas RPCs de devolução.
- Financeiro: `fin_contas`, `fin_categorias`, `fin_lancamentos`, `fin_caixa_sessoes`. **Venda,
  estorno e reembolso de devolução são DERIVADOS das fontes** (`marketplace_orders`,
  `order_refunds`, `devolucoes`, em `fin__movimentos`), nunca copiados; em `fin_lancamentos`
  mora só o que não tem fonte (`origem` manual, sangria, suprimento, ajuste de caixa). Escrita
  só pelas RPCs `fin_*` (gate `is_admin()` dentro).
- `assinatura_da_loja`: **só leitura no app** (sem grant de escrita; quem grava é o projeto de
  cobrança — [runbook](docs/runbooks/assinatura-da-loja.md)).
- Cartão: `config_pagamento_cartao` e, em `marketplace_orders`, `tentativas_de_pagamento`,
  `metodo_online` (pix|credito|debito), `parcelas` e `estorno_manual_registrado_em`.

**Dinheiro (BRL, numeric 10,2).** `payment_status` CHECK: `aguardando | pago | recusado |
expirado | estornado | pago_apos_expirar | recebido_na_entrega`. O sétimo valor (venda
paga na mão, ex.: PDV) só é gravado pela RPC `registrar_pagamento_recebido`
(SECURITY DEFINER, só admin) — nunca por UPDATE direto. Reserva de estoque de
**30 minutos** (pg_cron expira e devolve estoque); o desafio 3DS do cartão estende
`expires_at` uma vez, até 40 min a partir da cobrança que voltou com desafio (só estende,
nunca encolhe — `expiracaoParaDesafio3ds`, `criar-pagamento/index.ts`).

**Fluxo do dinheiro (PIX e, desde 26/09/2026, cartão de crédito/débito pelo app — o cartão nasce
DESLIGADO em `config_pagamento_cartao` (crédito e débito `false`) e só é ligado no painel depois
do pedido de teste do [runbook de publicação](docs/runbooks/publicar-painel-cartao-devolucoes.md)):**
1. Checkout **exige conta** para pagar online (política P6).
2. `criar-pagamento`: decide criar / reconsultar / recusar; **Orders API** do Mercado Pago
   (`external_reference` = id do pedido, idempotência, PIX PT30M alinhado à reserva,
   realinhamento de `expires_at` com a data do MP); grava o id da cobrança e devolve o QR.
   Cartão: token do Card Payment Brick (o dado do cartão nunca passa pelo app); forma ligada e
   teto de parcelas conferidos em `config_pagamento_cartao` antes de tocar a vaga; 3DS pela
   Orders API (o desafio abre em iframe). Cartão **aprovado já no POST**: a resposta ao cliente
   sai igual e a criação confirma em segundo plano (`confirmarDepoisDaCriacao`), só pela prova do
   GET por id (mesma `provarPagamentoPelaConsulta` do `verificar`) + RPC `confirmar_pagamento` +
   efeitos (push/comprovante, uma vez só, provado localmente); o objeto do POST nunca é prova.
   Em 3DS/em análise quem confirma continua sendo o webhook, a reconciliação ou o `verificar`
   da tela (este, por prova).
   **Idempotência POR TENTATIVA** (`chaveDeIdempotencia`): PIX `<pedido>` na tentativa 0
   (byte a byte a chave de antes) e `<pedido>:<n>` depois; cartão `<pedido>:c<n>`, **sem o
   token** — no MP real, duas abas ou o retry de resposta perdida batem no MESMO 409
   `idempotency_key_already_used` (chave repetida, corpo diferente a cada token novo), e a vaga
   recebe o SENTINELA `verificando:<pedido>:c<n>:<limiteInferiorMs>` — o sufixo (epoch ms,
   `montarSentinela`) é o limite inferior gravado uma única vez, no nascimento do sentinela;
   achado da 6ª rodada de risco: a PRÓPRIA criação terminando em rede/timeout/5xx TAMBÉM ocupa a
   vaga assim, não só o 409 — até o webhook ADOTAR a cobrança (só pelo PAR `status:status_detail`
   reconsultado por id decide aprovação; `resolverSentinela` nunca decide "pago" sozinho, nem por
   `status` isolado) ou `resolverVagaEmVerificacao`/`resolverSentinela` (`_shared/mercadopago.ts`)
   liberarem. Liberar exige DOIS fatos, não um: (B2, 5ª revisão) a busca de orders de cartão do
   pedido é refiltrada por `external_reference` NO CLIENTE — o filtro do lado do MP não é
   confiável, e uma order de OUTRO pedido nunca é adotada; (B1, corrigido na 7ª rodada — a margem
   da 6ª apontava para trás e quase sempre liberava errado) TODAS as orders encontradas mortas **e**
   pelo menos uma criada DEPOIS do limite inferior do sentinela por uma margem PARA A FRENTE
   (`MARGEM_LIBERAR_APOS_LIMITE_MS`, 15s): a order da tentativa ANTERIOR nasce SEGUNDOS ANTES desse
   limite (é a própria liberação dela que o grava), então uma margem para trás sempre a incluiria;
   a order AMBÍGUA nasce DEPOIS, quando o cliente redigita outro cartão — **ressalva da 8ª rodada
   (achado #2, documentação)**: essa frase não vale quando a LIBERAÇÃO e a criação do cartão NOVO
   acontecem na MESMA chamada (troca PIX→cartão, cartão morto→cartão novo, sentinela liberado→
   cartão novo) — a order nova nasce só milissegundos DEPOIS do limite (a mesma chamada que acabou
   de gravá-lo), dentro da margem de 15s, e uma order ambígua NESSA chamada nunca libera sozinha
   (fica presa até `expires_at`). Resíduo aceito pelo revisor: sem dinheiro em jogo (a vaga só
   afeta o PRÓPRIO cliente que acabou de tentar); **correção da 9ª rodada (achado #3, texto)**: NÃO
   exige duas falhas seguidas — UMA única criação ambígua na troca já basta, DESDE QUE essa MESMA
   order ambígua acabe MORTA (recusada/cancelada/expirada) depois. Enquanto ela segue viva (ou
   desconhecida para o MP), `resolverSentinela` a encontra e adota normalmente — só quando ela
   morre é que a lista fica sem nenhuma order fora da margem, e a vaga fica presa até `expires_at`.
   Uma lista PARCIALMENTE indexada, que só mostra a order
   morta de uma tentativa ANTERIOR (sempre antes do limite), nunca libera. Nunca por um teto fixo
   de relógio; o único prazo que ainda libera por tempo é a
   própria reserva (`expires_at`), e uma aprovação tardia sobre isso vira `pago_apos_expirar`
   (P1), nunca uma segunda cobrança; **ressalva honesta**: a busca contra a Orders API está
   UNVERIFIED em produção (nome do campo da lista, nomes de parâmetro, formato de data, atraso de
   indexação — ver o comentário de `buscarOrdersDoPedido` e o checklist de medição no
   [runbook de publicação](docs/runbooks/publicar-painel-cartao-devolucoes.md) §6), então a
   garantia "nunca duas cobranças vivas" depende de essa busca não relatar como morta uma order
   que ainda está viva — divergindo, o cartão fica desligado.
   **Cartão recusado não cancela o pedido**: `liberar_cobranca_do_pedido` (só
   service role; não toca `payment_status` nem estoque) solta a vaga (`gateway_payment_id`) se ela ainda for daquela cobrança e o
   pedido seguir `aguardando`, soma `tentativas_de_pagamento`, e o cliente tenta outro cartão
   ou PIX na mesma reserva — `confirmar_pagamento('recusado')` só vale para PIX. Cartão em
   `action_required`/`created` é cancelado no MP antes de virar PIX; em `processing`, 409.
3. `webhook-mercadopago` (sem JWT; autentica por **HMAC x-signature**): nunca confia no
   corpo — reconsulta o MP e **confere o valor (±R$ 0,05)**; chama a RPC
   **`confirmar_pagamento`** confirma pagamento (FOR UPDATE, idempotente);
   **`concluir_estorno`** conclui o ledger de estornos na mesma transação.
   Estorno integral de pending nunca pago cancela, devolve estoque e grava paid_at.
   Pedido já pago ou adiantado não cancela nem reestoca.
   Em pago/pago_apos_expirar: push aos admins; só em pago: comprovante por e-mail.
   Recusa/expiração de order de CARTÃO e order cancelada vão para `liberar_cobranca_do_pedido`,
   nunca para `confirmar_pagamento` (sem `payment_method.type` legível, decide o `metodo_online`
   gravado). Notificação da rota `payment` sobre id diferente do gravado só aplica
   pago/estornado se a order GRAVADA confirmar o mesmo desfecho (cobrança órfã não vira pago).
   A conclusão integral grava `paid_at` se ausente; a parcial preserva pagamento e data.
   Na virada para `estornado`, o gatilho `tr_marca_estorno_direto_do_pedido`
   (`marca_estorno_direto_do_pedido`, migration `20261176`) **só carimba
   `estorno_manual_registrado_em`** (BEFORE UPDATE OF payment_status, COALESCE — não toca
   status, valor nem estoque): é a data do estorno que o Financeiro usa.
4. `reconciliar-pagamentos` (pg_cron 10 min, segredo próprio): fila de 24h → MESMA RPC (e a
   mesma liberação da vaga para cartão recusado). A fila (`pagamentos_a_reconciliar`) alcança
   também o pedido que o lojista já adiantou para processing, shipping ou delivered antes do PIX
   confirmar (migration `20261349`); `confirmar_pagamento('pago')` nele grava a entrada sem mexer
   em status nem estoque.
5. Finais: pago segue entrega · pago_apos_expirar é dinheiro fora do fluxo (P1) ·
   expirado teve estoque devolvido · recusado (só PIX; cartão recusado não é final) ·
   estornado (o app não estorna; parcial fica deliberadamente não mapeado).

**Convidado:** OTP por e-mail amarrado a **UM pedido** (e-mail + whatsapp + fragmento do
id; 15 min; 1 envio por pedido a cada 60s — protege a cota ~100/dia do SMTP da loja).

**Integrações:** Mercado Pago (Orders + Payments API; Card Payment Brick do SDK JS v2 no
checkout) · busca de CEP (ViaCEP, com OpenCEP e AwesomeAPI de reserva, em
`src/lib/provedores-de-cep.ts`) · Melhor Envio e Frenet (frete em `calculate-shipping`; etiqueta
de ida e código de postagem reverso da devolução em `melhor-envio-etiqueta`) · SMTP da loja (OTP
e comprovante) · Web Push (VAPID) · wa.me (deep links) · linkrastreio. Sem axios — tudo `fetch`.

### Políticas declaradas pelo dono (Gabriel)

- **P1 — Pago após expirar: HONRAR.** O app deve reconhecer o pagamento tardio e corrigir
  o pedido. Evolução futura: botão no pedido para reanálise pelo usuário.
- **P2 — Valor divergente** (além da tolerância de ±R$ 0,05): devolver e solicitar novo
  pagamento.
- **P3 — Reembolso:** política de CADA lojista (o assinante configura a sua) — desde 26/09/2026
  em `politica_devolucao` (Ajustes → Trocas e devoluções), com os mínimos da lei por CHECK
  (arrependimento ≥ 7 dias, vício ≥ 30). Devolução de produto entregue: `devolucoes` (local ou
  nacional, etiqueta reversa do Melhor Envio); reembolso pelo ledger `order_refunds` + edge
  `estornar-pagamento` quando o pedido foi pago pelo app (até 180 dias), senão reembolso manual
  registrado na devolução — os dois descontam o que outra devolução do mesmo pedido já devolveu.
- **P4 — Cupons:** regras definidas na criação/edição pelo lojista; ao tocar no código de
  cupom, **eliminar os contadores duplicados** (`usage_count`/`used_count`).
- **P5 — Frete:** hoje flat_fee + cotação (Melhor Envio/Frenet). Direção: presets de
  estratégias de frete grátis (envio local vs nacional via API de transportadora),
  configuráveis pelo lojista — avançado e simples.
- **P6 — Convidado não paga online — permanente.** O app exige login para concluir a
  compra.
- **P7 — Planos/assinaturas:** inexistentes hoje; a arquitetura será definida
  organicamente conforme a entrada de lojistas assinantes.

### Protocolo de papéis (posturas, não cargos)

O antigo time de 10 subagentes vira **posturas de trabalho** executadas com os agentes
nativos do ZCode (general-purpose, Explore, judge, feature-dev):

- **Investigar antes de agir** — fonte oficial primeiro, relatos depois; pesquisa tem a
  profundidade que o custo do erro manda.
- **Escrever o plano antes do código** em tarefa não trivial; uma tarefa por execução.
- **Revisar após escrever** — quem escreveu não é testemunha; revisão é contexto limpo.
- **O risco define o que exige revisão** (tabela abaixo); tamanho não decide nada.
- **Leitura paraleliza; escrita só paraleliza com faixa provada** — varreduras e verificações
  em paralelo; escrita no mesmo arquivo, nunca. A ÚNICA exceção é o `/paralelizar`: cada frente
  escreve no **worktree próprio**, numa **faixa de arquivos** que `scripts/paralelo/frente.mjs
  validar` provou disjunta das demais ([método](docs/processo/ARQUITETURA-PARALELA.md)).
- **Sócio/decisão:** tudo que é produto, dinheiro, público ou irreversível sobe ao
  Gabriel com recomendação — nunca menu sem conta feita (melhora, piora, conserto, bem maior).

#### Orquestração por camadas de modelo

A sessão orquestra e despacha subagentes; a camada de modelo segue o risco (padrão
oficializado pelo dono em 02/09/2026 — Missão 05.2):

| Trabalho | Camada |
|---|---|
| Explorar, executar, implementar mecânico | subagente **Flash** (leitura paraleliza) |
| Rotina (fora do mapa de risco) | **Flash** escreve + **5.3** revisa |
| Mapa de risco: RLS/migrations, edge functions, auth/OTP, checkout, service worker | **5.3** implementa + **5.3** revisa |
| Debug | **Flash** tenta; **2 falhas** escalam para o **5.3** |

O brief de subagente é SEMPRE autocontido — objetivo, arquivos, travas relevantes e o
que trazer de volta: subagente não vê a sessão. Valem em toda camada as regras de cima:
escrita serial (salvo a exceção do `/paralelizar`, acima); quem escreveu não revisa; decisão de produto sobe ao Gabriel com a conta feita.

## Banco de dados — regras que não se negociam

- **RLS.** Toda tabela de dado de usuário nasce com Row Level Security ativado.
- **`SECURITY DEFINER`.** Privilégio elevado exige `search_path = public` explícito; só
  crie RPC se for necessária e auditada.
- **Tipagem estática.** Mudou o schema, regenere os tipos (`supabase gen types`) — senão
  o front mente sobre a forma do dado.
- **Este banco é de DESENVOLVIMENTO** (~64 pedidos fictícios em 5 meses). Escrever nele é
  barato; o que o código **faz** se replica em cada loja — é lá que existe dinheiro. O
  rigor é sobre o que se replica, não sobre este banco.
- **Nunca `supabase db push`.** A fila está zerada (105 migrations, todas casadas no
  ledger; um push hoje é no-op) — mas **nenhum cliente pode ter o schema reproduzido a
  partir do repositório** (baseline + 98 históricas colidem num banco zerado; ADR 0002).
  Migration nova chega à loja pelo workflow `aplicar-migrations.yml` (`workflow_dispatch`:
  prova `BEGIN/ROLLBACK` + apply, arquivo por arquivo). Ele grava a versão em
  `supabase_migrations.schema_migrations` na mesma transação do apply
  (`ON CONFLICT DO NOTHING`; o `rollback-manual-` apaga a linha) e, **antes de qualquer
  prova ou apply**, consulta o ledger só para leitura (lista de `rollback-manual-` não
  passa por essa consulta, porque precisa da linha para apagá-la): versão da lista já
  registrada, versão repetida na lista ou consulta que falha **param o run** sem aplicar
  nada. Reaplicar de propósito exige `permitir_reaplicar=true` (que não libera a faixa
  histórica `20261160`–`20261166`). O `scripts/db-apply.cjs` tem a mesma guarda do ledger
  (flag `--permitir-reaplicar`) e a mesma recusa da faixa histórica: se a conexão
  (`DATABASE_URL`) é da CAF ou da Savy (reconhecidas pelo ref no host `db.<ref>.supabase.co`
  ou no usuário do pooler `postgres.<ref>`) e algum arquivo da lista, inclusive
  `rollback-manual-`, está na faixa, ele recusa **antes de conectar**, e a flag não libera;
  lojas novas e de teste seguem livres. A verificação final do workflow confere um
  conjunto fixo de RPCs, não a migration nova. As `20261175`–`20261178` (PR #666), a `20261179`
  (correção pós-revisão de `cancelar_devolucao` e a RPC
  `admin_devolucao_liberar_vinculo_reverso`, achados A1/R1/R2 da etiqueta reversa de devolução) e
  a `20261180` (achado de risco do cliente não cancelar com cartão vivo) sobem por ele, cada uma
  no seu run — a 79 e a 80 sempre como passo À PARTE, só depois de 75–78 estarem no ar e
  conferidas —, conforme o registro
  [histórico do PR #666](docs/runbooks/publicar-painel-cartao-devolucoes.md) (seção 7 cobre a 79).
  Para o procedimento vigente de publicação, conferência e rollback, use
  [produção — fonte única](docs/runbooks/producao-unica-fonte.md).
- **Migration não leva `BEGIN`/`COMMIT`.** Com eles, o `ROLLBACK` do script de prova vira
  no-op e a mudança fica gravada.
- **Backup depende do plano.** O Supabase oferece [backup diário automático](https://supabase.com/docs/guides/platform/backups) nos planos Pro, Team e Enterprise, não no Free. Confira o plano de cada loja e não conte com backup para desfazer migration que altera dados.
- **Livro de registro (20261510000000).** Antes de UPDATE/DELETE em 17 tabelas de dinheiro (pedido, itens, estorno,
  histórico de pagamento, devolução e itens, produto, variação, categoria, cupom, fornecedor, caixa, configuração da loja,
  cartão e política de devolução), o banco guarda a versão antiga em `public.livro_de_registro` por 90 dias (gatilho por
  comando que nunca derruba a gravação; ninguém de aplicação lê). Desligar na hora: `UPDATE public.livro_de_registro_chave
  SET ligado = false, motivo = '...', mudado_em = now();`. Desfazer por ele: [roteiro](docs/runbooks/desfazer-pelo-livro-de-registro.md).
  **SQL em massa nestas tabelas é UM comando** (cada comando abre uma subtransação no gatilho; muitos na mesma transação
  estouram o cache de subtransações). **`TRUNCATE` nelas é proibido** (não passa pelo gatilho e não deixa versão antiga).
- Nunca `--no-verify` no commit — o `secretlint` do
  pre-commit é a única trava contra credencial vazada (o histórico já teve chave commitada).

## Verificação — o que realmente cobra

A lista abaixo é a verificação local. A ordem de cada job do CI está no
[`.github/workflows/ci.yml`](.github/workflows/ci.yml). No job de build, depois do build com
identidade fictícia (modo `fixture`), o CI também roda
`npx vitest run --config vitest.porteiro.config.ts` para provar que dois endereços servem
as lojas certas, antes de medir o tamanho.

```bash
npm ci
npm run typecheck      # tsc -b --force
npm test               # test:edge + test:unit + test:front
npm run build
npm run lint:links
npm run lint:ratchet
npm run size
```

`npm test` são três suítes com runners diferentes: `test:edge` (Deno,
`supabase/functions/`), `test:unit` (Deno, `tests/`) e `test:front` (Vitest,
`tests/front/`).

**`npm run size` é portão DIVIDIDO** (decisão do dono, 26/09/2026): JS que a cliente pode
baixar **≤ 738 kB** (hoje, `.size-limit.cjs`; 734 até 05/12/2026, quando a #2152 mediu 737,20 kB Brotli no CI com o fluxo de desistência sem conta; 730 até 03/12/2026, quando o trem 16 sobre `cc3adfd9c` com T28-A, T29-A, T29-B, T34-A, T35-B e T40-A mediu 730,59 kB no fixture local — +587 B acima de 730 kB, deixando 3,41 kB de folga em 734 kB para o Linux CI e nota da `1.5.264`; 728 até 03/12/2026, quando o trem 11 combinado com o trem 10 #2456 na base `62d24315` mediu 726,82 kB no fixture local — antes 726,03 kB — deixando só 1,18 kB abaixo de 728 kB; 726 até 03/12/2026, quando o trem 9 + escala 300 combinado com o Trem Front Hardening mediu 725,78 kB no fixture local; 724 até 03/12/2026, quando o Trem Front Hardening mediu 724,05 kB e o trem 9 + escala 300 isolado mediu 724,33 kB; 722 até 03/12/2026, quando o trem 8 mediu 722,68 kB com blindagens de navegação, produto, perfil e perguntas; 721 até 02/12/2026, quando o trem 5 mediu 721,06 kB ao juntar #2398 e canais realtime; 720 até 02/12/2026, quando o #2398 mediu 720,4 kB após juntar com o trem 1 e #2441; 719 até 02/12/2026, quando o trem 1 mediu 718,72 kB, folga menor que o ruído; 718 até 02/12/2026, quando o CI mediu 718,09 kB na #2377; as subidas de 688 a 718 estão só em `.size-limit.cjs`; 688 desde 20/11/2026, quando a 1.5.221 mediu 686,83 no CI; 686 de 19/11 a 20/11/2026, quando a 1.5.220 mediu 685,15 no CI; 685 até 19/11/2026; 684 até 17/11/2026, quando a 1.5.208 mediu 684,36; 680 até 17/11/2026, quando a 1.5.204 mediu 680,21; as subidas de 652 a 680 entre 12/11 e 15/11/2026 estão só em `.size-limit.cjs`; 652 até 12/11/2026; 648 até 10/11/2026, quando o CI mediu 648,07 numa base sem mudança de front, de tanto que o teto já estava justo; 647 até 10/11/2026; 646 até 09/11/2026; 643 até 08/11/2026, quando a 1.5.158 mediu 643,26; 641 até 07/11/2026, quando a 1.5.156 mediu 642,05; 639 até 07/11/2026, quando a 1.5.155 mediu 639,61; 638 até 07/11/2026, quando a 1.5.154 mediu 638,01; 635 até 07/11/2026, quando a 1.5.153 mediu 636,67; 633 até 07/11/2026, quando a 1.5.151 mediu 632,65; 631 até 07/11/2026, quando a 1.5.150 mediu 631,07; 628 até 06/11/2026, quando a 1.5.147 mediu 628,71; 625 até 06/11/2026, quando a 1.5.146 mediu 626,36; 622 até 06/11/2026, quando a 1.5.144 mediu 623,12; 619 até 06/11/2026, quando a 1.5.143 mediu 620,64; 617 até 06/11/2026, quando a 1.5.141 mediu 617,94; 615 até 06/11/2026, quando a 1.5.140 mediu 616,35; 614 até 06/11/2026, quando a 1.5.139 mediu 614,21; 613 até 06/11/2026, quando a 1.5.137 mediu 613,3; 610 até 06/11/2026, quando a 1.5.136 mediu 612,42; 609 até 05/11/2026, quando a 1.5.135 mediu 609,2 e o teto subiu 1 kB; 608 até 05/11/2026, quando a 1.5.130 mediu 608,05 e o teto subiu 1 kB; 607 até 05/11/2026, quando a 1.5.125 mediu 607,06 e o teto subiu 1 kB; 606 até 04/11/2026, quando a 1.5.122 mediu 606,27 e o teto subiu 1 kB; 605 até 04/11/2026, quando a 1.5.120 mediu 605,14 e o teto subiu 1 kB; 604 até 04/11/2026, quando a 1.5.118 mediu 603,8 e o teto subiu 1 kB; 603 até 04/11/2026, quando a 1.5.117 mediu 602,92 e o teto subiu 1 kB; 602 até 04/11/2026, quando a 1.5.116 mediu 602,37 e o teto subiu 1 kB; 601 até 03/11/2026, quando a 1.5.113 mediu 601,13 e o teto subiu 1 kB; 600 até 03/11/2026, quando a 1.5.112 mediu 600,28 e o teto subiu 1 kB; 599 até 02/11/2026, quando a 1.5.111 mediu 599,1 e o teto subiu 1 kB; 598 até 31/10/2026, quando a 1.5.106 mediu 598,06 e o teto subiu 1 kB, registrado em `.size-limit.cjs`; o histórico abaixo é anterior e ficou velho: 560 depois de 22/10/2026, era 556 até 22/10/2026 e 552 até 21/10 — o dono aprovou as subidas para os cards novos de frete grátis e ofertas e para o redesenho da tela de produto; ver `.size-limit.cjs`) e JS só do painel **≤ 654 kB** (hoje, `.size-limit.cjs`; 650 até 03/12/2026, quando o trem 16 sobre `cc3adfd9c` com T33-A fatiamento de push e T38-Front-A PDV mediu 650,5 kB no fixture local — +505 B acima de 650 kB, deixando 3,5 kB de folga em 654 kB para o Linux CI e nota da `1.5.264`; 647 até 03/12/2026, quando o trem 13 pós-merge com o #2187 e o trem 12 #2459 na base `12e8b0da` mediu 646,69 kB no fixture local — antes 644,7 kB — deixando só 0,31 kB abaixo de 647 kB; 644 até 03/12/2026, quando o trem 11 combinado com o trem 10 #2456 na base `62d24315` mediu 643,73 kB no fixture local — antes 643,37 kB — deixando só 0,27 kB abaixo de 644 kB; 641 até 03/12/2026, quando o trem 9 + escala 300 mediu 642 kB isolado e 642,22 kB combinado com o #2452 no fixture local; 640 até 02/12/2026, quando o trem 6 mediu 640,1 kB com travas de concorrência, rollback e fail-closed em 12 arquivos do painel; 638 até 02/12/2026, quando o CI mediu 638,08 kB na #2403 e o teto subiu 2 kB; as subidas de 558 a 638 estão só em `.size-limit.cjs`; 558 desde 21/11/2026, quando a 1.5.230 mediu 554,15 no CI; 554 de 20/11 a 21/11/2026, quando a 1.5.228 mediu 550,27; 550 até 20/11/2026; 546 até 18/11/2026, quando a 1.5.209 mediu 546,09; 522 até 07/11/2026, quando a 1.5.156 mediu 524,49; 519 até 07/11/2026, quando a 1.5.153 mediu 520,37; 518 até 07/11/2026, quando a 1.5.151 mediu 517,80; 515 até 06/11/2026, quando a 1.5.148 mediu 515,05; 513 até 06/11/2026, quando a 1.5.147 mediu 513,51; 513 desde 06/11/2026, 1.5.144, medido 511,45; 511 desde 06/11/2026, 1.5.141, medido 509,17; 509 desde 06/11/2026, 1.5.137, medido 508,03; 507 desde 06/11/2026, 1.5.136, medido 506,55; 506 desde 05/11/2026, 1.5.135, medido 505,27; 504 desde 05/11/2026, 1.5.130, medido 502,99; 503 desde 04/11/2026, 1.5.121, medido 502,11) (subida anterior a esta, 17/10/2026, 467→471 e corrigido para 472 no mesmo dia pelo Financeiro medido; decidida com o sócio para o redesenho das telas; daí em diante só com compensação em kB; era 467 depois de 16/10/2026, 450 até 15/10/2026, 455 até a integração dos lotes 36 a 41, 460 até juntar com o lote 4, 464,5 até o lote R1 do reembolso, 466 até o lote R1 — esse passo é decisão do dono, delegada à hub em 15/10/2026 ("você escolhe a melhor opção por mim") — e 467 a partir de 16/10/2026 só pela chave anti-duplicação do lançamento financeiro, PR #981, autorizada pela sessão que coordena o lote; tudo registrado em `.size-limit.cjs`; o dono pode vetar e voltar a 466 (ou 464,5); brotli por arquivo), CSS ≤ 100 kB, leitor
zxing ≤ 400 kB (`.size-limit.cjs`). Quem classifica cada chunk é o **grafo real do Rollup**,
nunca o nome do arquivo: o plugin `scripts/portaoDividido.ts` (`generateBundle`, só no build)
faz a busca a partir das entradas sem atravessar a fronteira (entrada dinâmica que contém
`AdminArea.tsx` ou tela de `src/views/admin/**`, exceto `AdminLoginView`, que é pública): o
alcançado é cliente, o resto é painel. Grava `.portao-tamanho/<dist|dist-test>.json`; o
`.size-limit.cjs` falha fechado se o JSON faltar ou não bater com os `assets/*.js` do disco
(`scripts/validarPortaoDeTamanho.cjs`) — rode `npm run build` antes. Subir teto ou mexer na
fronteira é decisão do dono, não ajuste de CI.

**Suite pesada sem lotar a RAM local: rodar na nuvem (gasta minutos da cota do plano do repositório privado).** O workflow
`.github/workflows/rodar-na-nuvem.yml` (`workflow_dispatch`) roda UMA suíte no runner do
GitHub, com os mesmos passos de instalação do `ci.yml` (Node 24, `npm ci`, Deno 2.x), sem
segredo nenhum (`contents: read`, 30 min de teto). **Custo:** o repositório virou privado em
30/11/2026 e este workflow roda em `ubuntu-latest` (`rodar-na-nuvem.yml:74`), então cada execução
gasta minutos da cota do plano; use só quando a máquina local não dá conta. Suítes: `front` (`npx vitest run`),
`unit`, `edge`, ou `arquivo` (vitest de um caminho em `tests/front/`). O script faz tudo
(empurra o commit para `claude/nuvem-<sha12>` (e a apaga no fim) se ele ainda não está no GitHub, dispara, espera e
imprime máquina, tempo e as linhas que falharam):

```powershell
powershell -File scripts\nuvem-testar.ps1 -Suite front
powershell -File scripts\nuvem-testar.ps1 -Suite arquivo -Arquivo tests/front/mappers.test.ts
```

Só o que está **commitado** vai; os hooks de git do push rodam normalmente (o `typecheck`
do pre-push leva ~1 min). O GitHub só dispara workflow que **já existe na branch padrão**:
mudança no próprio `rodar-na-nuvem.yml` só passa a valer depois de juntada. Isto NÃO
substitui o `ci.yml` (portão do PR): não roda tipos, build, lint nem tamanho. Para ver os
resultados sem o script: `gh run list --workflow rodar-na-nuvem.yml` e `gh run view <id> --log-failed`.

Duas leituras que enganam:

- **`eslint` tem teto de warnings pré-existentes e 0 erro — os DOIS reprovam se subirem.**
  `scripts/lint-ratchet.mjs` reprova qualquer contagem acima do teto de
  `.lint-baseline.json` (o arquivo é a fonte; se este texto divergir dele, o arquivo manda).
  Warning pré-existente (dentro do teto) não reprova; warning **novo** reprova como erro.
- **`lint:ratchet` acusa Biome acima do teto no Windows por causa de CRLF** — Biome só é
  cobrado no CI (Linux). Ruído explicado não dispensa olhar: meça a parte que o CRLF não
  cobre para arquivo NOVO.

Hooks de git ativos (`lefthook.yml`): `secretlint` e guarda de branch no pre-commit,
`commitlint` no commit-msg, guarda de branch + `typecheck` no pre-push. As suítes `.bat`
em `C:\Users\Gabriel\Documents\Ferramentas para projetos\` são complementares (acessibilidade,
SEO, PWA) — mas **quem reprova o PR é o CI**. Cole a saída real no relatório: "deve estar
passando" não é evidência.

## Mural e árvore compartilhada

Este repositório costuma ter várias sessões na mesma árvore. Antes de tocar em arquivo:

```
node "C:\Users\Gabriel\.claude\mural\mural.mjs" core_app_mkt
```

Registre sua frente em `~/.claude/mural/core_app_mkt/frentes/<apelido>.md` reivindicando
os arquivos ANTES de editar (protocolo em `~/.claude/mural/COMO-FUNCIONA.md`; terreno e
faixas de migration em `~/.claude/mural/core_app_mkt/_REGRAS.md`). As três travas, que
entram no prompt de TODO subagente:

1. Nunca `git stash`, `checkout`, `restore`, `clean` nem `reset`. Para comparar com o
   original, `git show HEAD:<caminho>`.
2. Nunca `git add` seguido de `git commit` — o índice também é compartilhado. Use
   `git commit -- <caminho> [<caminho>…]`.
3. Arquivo compartilhado não entra no seu commit — vira commit próprio depois que todos
   terminarem, ou entra por montagem cirúrgica.

Estas travas protegem a árvore COMPARTILHADA. Uma frente de `/paralelizar` trabalha no seu
próprio worktree (índice privado) e commita **só** por `node scripts/paralelo/frente.mjs
commitar`, que recusa arquivo fora da faixa e deixa os hooks rodarem; nunca `push`, `merge` ou
`checkout` dentro da frente. Arquivos como `package-lock.json`, `src/types/database.types.ts`,
`src/App.tsx`, `src/config/rotas.ts` e `vercel.json` não pertencem a nenhuma frente — viram
PEDIDO ao integrador (lista em `scripts/paralelo/faixas.mjs`, `COMPARTILHADOS_PADRAO`).

## Mapa de risco — quando a revisão é cara

**Revisão cara obrigatória, independente do tamanho do diff, se o diff toca:**
`supabase/migrations/` · RLS ou `SECURITY DEFINER` · `supabase/functions/` · auth/OTP ·
checkout/pagamento · service worker · qualquer assinatura consumida por outro módulo.
Desde 26/09/2026 (PR #666) entram também: RPCs de devolução/reembolso e `fin_*` (dinheiro),
todo gatilho em `marketplace_orders` (o `tr_marca_estorno_direto_do_pedido` roda dentro de
todo UPDATE que vira `estornado`, inclusive o de `confirmar_pagamento`), `vercel.json`
(CSP — o Brick e o desafio 3DS são iframes do Mercado Pago; o COEP
`credentialless` que ficou aqui foi removido em 26/09/2026, decisão do dono, por travar o
Brick sem prova de que o Mercado Pago serve os iframes de Secure Fields com COEP +
`Cross-Origin-Resource-Policy: cross-origin`) e `scripts/portaoDividido.ts` (a fronteira
decide o que a cliente baixa).
**Ligar crédito/débito em `config_pagamento_cartao` é decisão de dinheiro do Gabriel**, depois
do teste do runbook — nunca efeito colateral de deploy.
Os erros mais caros daqui foram triviais de escrever (`BEGIN`/`COMMIT` numa migration
gravou em produção; deploy sem `--no-verify-jwt` derrubou o OTP; remetente em sandbox não
entregou e-mail). Ordem de publicação também é risco: function antes da migration derruba
todo PIX (503 — `criar-pagamento` lê `tentativas_de_pagamento`). Quem escreveu não revisa o
próprio trabalho; o revisor pode recusar a classificação de baixo risco (devolve `ESCALAR`).
Na dúvida, revisão cara.

## Deploy e logs

Deploy na Vercel (config em `vercel.json`). Não há MCP de deploy configurado — build e
logs pelo painel da Vercel ou pela CLI. Depois de deploy: aviso de compilação, pacote
duplicado, erro de geração de página; em falha de usuário, os logs de Edge Function.
`version.json` e o service worker são regenerados no build — a atualização do PWA é com
consentimento do usuário (`registerType: "prompt"`).

**Publicação que cruza banco e edge (26/09/2026).** Ordem padrão: banco pelo
`aplicar-migrations.yml` → funções pelo `publicar-functions.yml` → site. **Exceção:** NÃO aplique o
lote `20261209`/`20261210` até comprovar que `criar-pagamento` e `webhook-mercadopago` estão no ar
em cada loja conforme a release, mesmo que `scripts/frota/publicar-release.mjs` já imprima o
comando de aplicar.

**Trem do backend: terça e quinta (26/11/2026).** Backend é o que precisa rodar em CADA loja:
migration, edge function, mudança de banco. Ele só sai na terça ou na quinta. Telas (só front)
saem todo dia. **Exceção:** dinheiro ou segurança sai na hora, com o motivo escrito na nota da
release e no PR. Por quê: com 6 a 300 lojas, cada mudança de banco é aplicada e conferida loja
por loja; dois dias fixos por semana juntam o lote e cortam o risco e o trabalho repetido. A
conferência é o passo 0 de [`.claude/commands/release.md`](.claude/commands/release.md).

O preview da Vercel fala com o banco da loja (ADR 0001), então tela nova que chama RPC nova só funciona no
preview depois das migrations. O
[roteiro do PR #666](docs/runbooks/publicar-painel-cartao-devolucoes.md) é histórico.
O procedimento vigente de publicação, conferência e rollback está em
[`docs/runbooks/producao-unica-fonte.md`](docs/runbooks/producao-unica-fonte.md).

**Versão por release (22/09/2026).** Cada release pública nova recebe incremento de
patch no `package.json` e nas duas raízes do `package-lock.json` (`1.5.1`, depois
`1.5.2`, `1.5.3`…), com conferência de que o `codeVersion`/`version.json` do build
carrega o número novo. NÃO incrementar por build/preview: o `deliveryVersion` completo
(sha + identity) continua distinguindo builds; o núcleo semver só avança em release —
é ele que o aviso de atualização mostra.

`robots.txt` e `sitemap.xml` (SEO, issue #117): o build ainda gera um par
(`scripts/sitemap.mjs` consulta a `vw_produtos_public` e sobrescreve as sementes versionadas
em `public/`, que servem o `vite dev`; modo fixture não sai para a rede) — mas é UM par, com o
endereço da loja que o build conhece, e na Vercel todas as lojas dividem o mesmo build. Por isso,
em produção, **quem responde os dois caminhos é o porteiro, por host** (`atenderMapaDoSite`,
`src/hospedagem/mapaDoSite.ts`; defeito multiloja-frota-3, 23/10/2026): `robots.txt` com o
`Sitemap:` do endereço que respondeu; `sitemap.xml` com a URL estática da raiz (`/`) mais os produtos de
`vw_produtos_public` do banco DAQUELA loja (cache de 10 min por endereço; banco fora = último mapa
bom por até 1h, depois só as estáticas — nunca erro, nunca o mapa de outra loja). O gerador do
build e o de borda são dois arquivos que precisam dar a mesma saída (`tests/front/mapa-do-site.test.ts`
confronta os dois).

## Testes e estabilidade

- **Isolamento antes de promover.** Mudança estrutural em estado global (Context de
  Autenticação, de Carrinho) se testa isolada antes de entrar no código do projeto.
- **Fluxos críticos.** Carrinho, cupom, checkout e Q&A validados em mais de um cenário
  de rede; responsivo e offline.
- **Leia a saída e se autocorrija** quando algo falhar.

## Ferramentas agênticas deste repo (ZCode)

- **Orquestrador de skills:** `skill-router` (MCP) — `buscar_skill` → `carregar_skill` →
  `ler_recurso_skill` antes de tarefa não trivial; **declare as skills usadas** no fim da
  resposta.
- **`context7`** — API de biblioteca (React 19, Vite, Supabase JS, Deno) em vez de memória.
- **`serena`** — navegação de código (símbolos e referências) em vez de grep cego.
- **`supabase` (MCP)** — schema, RLS, RPC, geração de tipos.
- **Frentes paralelas** — `/paralelizar` (comando), agente `frente`, `scripts/paralelo/`:
  trabalho grande em várias frentes ao mesmo tempo, sem conflito. Método e limites em
  [`docs/processo/ARQUITETURA-PARALELA.md`](docs/processo/ARQUITETURA-PARALELA.md).
- Não invoque ferramenta que não está na sua lista; diga que não tem e siga com o que tem.
