# Carregador do catálogo das lojas novas

**Pedido (08/12/2026):** a loja vendida recebe o catálogo pré-configurado pela IA, a partir de PDF
ou fotos que o dono junta. A IA lê, monta a lista, a lojista confere, o carregador grava.

**Sem migration e sem mudança no app.** É script que roda no PC do dono, no molde de
`scripts/frota/criar-dona.mjs`. A loja nº 1 pode ser cadastrada pelo painel; isto serve da nº 2 em
diante (ou da nº 1, se ficar pronto e provado no ensaio).

## Fatos do código (base `c40c9b091`, conferir antes de usar)

- `salvar_produto_com_grade` só EDITA (recusa "Produto não encontrado",
  `20261395100000_...sql:164-169`). Criar = produto desligado, depois `product_variants`, depois
  ligar (`src/hooks/useProducts.ts:2158-2266`).
- O banco aceita preço 0 (`20261400000000_...sql:180` só cobra `>= 0`) e a vitrine mostra todo
  produto ativo: preço 0 venderia de graça. O painel recusa `<= 0`
  (`src/views/admin/AdminProductFormView.tsx:2705`); a TruthGate só recusa negativo.
- O checkout cobra `COALESCE(price_override, preco_venda)`: variação com preço 0 vende de graça.
- O balde `products` não limita tamanho nem formato (`20261071000000_...sql:44`).
- Frete lê peso e medidas; sem eles vale o padrão do banco (0,3 kg, 15×15×15 cm).
- Grave direto em `produtos` (os gatilhos disparam). `vw_produtos_admin` não serve: filtra
  `is_admin()`.
- O provisionamento da loja nova não semeia categoria nenhuma (nenhum `INSERT INTO categorias` nas
  migrations nem nos scripts); mesmo assim a categoria existente é reaproveitada pelo slug.

## Regras que o carregador tem de cumprir

1. Preço ausente, 0, NaN, negativo ou ambíguo ("1.299"/"1,299"): o item fica PENDENTE, fora da
   carga, numa lista "faltam preços". Nunca se inventa preço nem estoque. O preço vem na lista
   como TEXTO: número solto em JSON é recusado (`1.300` vira 1.3 sem aviso).
2. Variação sem preço grava `null` (herda o do produto); preço presente exige > 0, com a mesma
   regra de ambiguidade e a mesma lista "faltam preços".
3. Estoque ausente: pendente. Estoque (produto, variação ou soma) acima de 2147483647: recusado.
   `preco_original <= preço`, variação sem nome/valor, SKU ou código de
   barras repetido: recusado. Reaproveitar `TruthGate.verifyProductAxiom` e `verifyVariantAxiom`.
4. Estoque de produto com grade = soma das variações ligadas
   (`src/utils/estoque-das-variacoes.ts:44-48`); o número solto da lista é ignorado, com aviso.
5. Peso ou medidas ausentes: "FALTA peso (o frete vai calcular 300 g, 15x15x15)" no cartão e no
   ensaio. Avisa, não bloqueia.
6. Loja certa: o `ref` da loja vai DENTRO do conteúdo assinado e tem de ser igual ao `--ref`. Os
   refs das lojas que já existem (`scripts/frota/lojas.json`) são recusados. O ensaio mostra o nome
   da loja lido dela.
7. Chave de serviço lida pelo OAuth no PC do dono (como `criar-dona.mjs`), só com `--gravar`; nunca
   impressa, nunca gravada em arquivo.
8. Só escreve em `produtos`, `product_variants`, `categorias` e no balde `products`.
9. Ensaio por padrão; gravar exige `--gravar` e `--assinatura`. Recusa loja que já tem pedido, e
   loja com produto ou variação fora do lote. Confere SKU e código de barras contra o banco.
10. Só grava lista cuja assinatura (SHA-256 do conteúdo em ordem estável) é a aprovada. O SHA-256 de
    cada foto vai dentro do conteúdo assinado: arquivo trocado depois da aprovação é recusa.
11. Categoria: criada com as mesmas regras do painel (`src/hooks/useCategories.ts:403-419`: nomes
    reservados, nome sem letra, `slugDaCategoria`); o produto grava o nome EXATO da linha.
12. Só INSERE o que não existe. Linha existente diferente da lista: para e mostra a diferença,
    nunca sobrescreve. Produto que já existe DESLIGADO pode ter sido desligado pela lojista: o
    ensaio e o `--gravar` o listam ("continua DESLIGADO") e não o tocam. Única exceção, a pedido
    (`--ligar-desligados 4,7`, os números dos cartões): completar a grade e ligar só esses; sem
    número, ou com número que não é item pronto da lista, recusa. O produto novo da mesma rodada
    liga normalmente, depois de foto e grade confirmadas.
13. Id fixo por produto e nome de arquivo derivado do hash (no formato de
    `src/lib/piramide-da-foto-nomes.ts`): rodar de novo não duplica. O produto só liga depois de
    foto e grade confirmadas. Para no primeiro erro e diz o que gravou.

## Tarefas (TDD, um commit por tarefa; testes só nos arquivos nomeados)

1. `scripts/catalogo/listaDoCatalogo.ts` + `categoriaDoCatalogo.ts` +
   `tests/catalogo_lista_test.ts` (Deno): um caso por recusa e um pendente fora do lote.
   `tests/front/catalogo-categoria.test.ts`: as regras de categoria são as mesmas do painel.
2. `scripts/catalogo/assinaturaDaLista.ts` + `tests/catalogo_assinatura_test.ts`: um centavo muda a
   assinatura; ordem das chaves não muda; foto trocada muda.
3. `scripts/catalogo/paginaDeRevisao.ts` + `tests/catalogo_revisao_test.ts`: um cartão por produto
   com número fixo, foto, fonte do preço, peso, medidas e código de barras que serão gravados,
   "FALTA" visível (nunca "R$ 0,00"), legível no celular.
   Todo texto vindo da lista é escapado no HTML.
4. `scripts/catalogo/fotoDoProduto.mjs` + `tests/front/catalogo-foto.test.ts`
   (`// @vitest-environment node`): com `sharp`, girar pela orientação, apagar EXIF, JPEG até
   1600 px, cópias WebP 240/480/960 (qualidade 80), nomes pelas funções de
   `src/lib/piramide-da-foto-nomes.ts` (ver `useProducts.ts:3330-3360` e
   `src/lib/gerar-piramide.ts`). HEIC que o `sharp` não abrir: o item para com mensagem clara.
5. `scripts/catalogo/planoDeCarga.ts` + `tests/catalogo_plano_test.ts`: lista aprovada + estado da
   loja → operações em ordem; repetir com tudo gravado = zero operações; assinatura diferente recusa.
6. `scripts/frota/carregar-catalogo.mjs` + `tests/frota_carregar_catalogo_test.ts` (`fetch`
   falso): ensaio não grava; loja com pedido recusa; a chave não aparece na saída; preço 0 nunca
   chega a gravar.
7. `docs/runbooks/carregar-catalogo.md`: pasta de arquivos → sessão lê → lista → aprovação da
   lojista → ensaio → `--gravar` → conferir a vitrine.
8. **Prova de ponta a ponta na loja de ensaio** (`ikcous-sentinela-1`, 10/12), com 3 produtos
   inventados: preço lido de volta em `vw_produtos_public` igual ao da lista. Sem isso o carregador
   não toca loja de cliente.
9. `diretor`: conferir o conjunto contra o pedido.

Tarefas 1, 2, 5 e 6 tocam dinheiro ou chave: revisão Opus do SHA final.
