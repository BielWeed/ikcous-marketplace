# Carregar o catálogo de uma loja nova

A IA lê o PDF ou as fotos da loja, monta a lista, a lojista confere no celular e o carregador
(`scripts/frota/carregar-catalogo.mjs`) grava. Plano e regras:
[`2026-12-08-carga-do-catalogo`](../superpowers/plans/2026-12-08-carga-do-catalogo.md).

> **Antes da primeira loja de cliente:** o carregador precisa ter passado pela prova de ponta a
> ponta na loja de ensaio (`ikcous-sentinela-1`), com 3 produtos inventados e o preço lido de volta
> em `vw_produtos_public` igual ao da lista. Sem essa prova, não rode em loja de cliente.

## Quando serve e quando não serve

Serve para **loja nova**: sem pedido nenhum e sem produto cadastrado fora desta lista. Em qualquer
outro caso ele recusa. Ele só insere: não apaga, não troca preço e não sobrescreve nada do painel.
IKCOUS e Savy são recusadas antes de qualquer conexão.

**Loja já entregue** (a entrega por base terminou: reserva `ikcous_reserva_entrega` pronta): a
lojista pode ter cadastrado produtos e até vendido antes da carga. Ali o carregador segue:

- o que é dela no painel e o pedido aparecem em `Avisos` e não são tocados;
- item da lista com o mesmo nome de um produto do painel (sem contar acento, maiúscula, espaço e
  pontuação) **fica de fora**, listado na saída. Nome diferente para o mesmo produto o carregador não
  percebe: confira os avisos antes de gravar.

**Antes da entrega** (base em branco de entrega pelo celular, sem conta e em manutenção): é a única
exceção à regra de nunca inventar preço. Item sem preço no material entra com um preço de exemplo
**e estoque 0**, com `"fontePreco": "EXEMPLO"`, aparece como "Esgotado" e vai na lista que a lojista
recebe para conferir. Aqui não há aprovação dela antes de gravar. Passos em
[pedido de loja nova](pedido-de-loja-nova.md#2-montar-antes-de-entregar). Loja já entregue **não**
tem essa exceção.

## O que precisa estar pronto

- A loja criada e instalada ([ligar loja nova](ligar-loja-nova.md)).
- A autorização da organização central no cofre deste computador (o passo `autorizar` de lá).
- O `ref` da loja: as 20 letras do projeto dela (o endereço da página do projeto no Supabase).
- O terminal aberto na pasta do projeto, com as dependências instaladas.

## 1. A pasta da loja, fora do repositório

O repositório é público: catálogo de cliente nunca entra nele.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\Documents\catalogos\minha-loja\fotos"
```

- `fotos\`: uma ou mais fotos por produto, em JPG, PNG ou WebP. Foto de iPhone em HEIC não abre:
  peça em JPG.
- O PDF ou as fotos de catálogo que a lojista mandou ficam na mesma pasta, para a sessão ler.

## 2. A sessão lê e escreve a `lista.json`

Peça à sessão do Claude para ler os arquivos da pasta e escrever `lista.json` ali. Forma (exemplo
inventado):

```json
{
  "ref": "abcdefghijklmnopqrst",
  "produtos": [
    {
      "numero": 1,
      "nome": "Vestido Exemplo",
      "descricao": "Tecido leve.",
      "categoria": "Vestidos",
      "preco": "49,90",
      "fontePreco": "catálogo.pdf, página 2",
      "fotos": ["fotos/vestido.jpg"],
      "pesoKg": 0.25,
      "variacoes": [
        { "nome": "Tamanho", "valor": "P", "estoque": 2 },
        { "nome": "Tamanho", "valor": "G", "estoque": 1, "preco": "54,90" }
      ]
    }
  ]
}
```

Outros campos aceitos: `precoOriginal` (o "de"), `estoque` (produto sem grade), `sku`,
`codigoBarras`, `larguraCm`, `alturaCm`, `comprimentoCm`. Campo desconhecido é recusado.

Regras de quem escreve a lista:

- **Preço é texto** (`"49,90"`), nunca número. `"1.299"` é ambíguo: escreva `"1299"` ou
  `"1.299,00"`.
- **Nunca inventar preço nem estoque.** O que não está nos arquivos fica de fora do campo, e o item
  aparece como pendente. Única exceção: montar a base antes da entrega (acima).
- Variação sem `preco` usa o preço do produto.
- `numero` é a identidade do item. Depois da primeira gravação, não renumere e não retire item.

## 3. A página para a lojista conferir

```powershell
node scripts\frota\carregar-catalogo.mjs --lista "$env:USERPROFILE\Documents\catalogos\minha-loja\lista.json" --ref abcdefghijklmnopqrst --revisao
```

Não fala com a loja. Escreve `revisao.html` na pasta e mostra a **assinatura**, um código de 64
letras e números que identifica esta versão da lista e das fotos.

Cada cartão mostra também o peso, as medidas e o código de barras que serão gravados: peça que
ela confira (peso errado muda o frete cobrado).

Mande o arquivo à lojista. Ela responde pelo número do produto ("o 3 é 59,90"). A cada correção,
rode o `--revisao` de novo (a assinatura muda) e mande a página nova. Guarde a assinatura da versão
que ela aprovou.

## 4. Ensaio (não grava)

```powershell
node scripts\frota\carregar-catalogo.mjs --lista "$env:USERPROFILE\Documents\catalogos\minha-loja\lista.json" --ref abcdefghijklmnopqrst --assinatura COLE_A_ASSINATURA_APROVADA
```

Confira, nesta ordem:

1. A primeira linha, `Loja: nome (domínio)`, é a loja certa.
2. `FALTAM PREÇOS` e `Ficam de FORA desta carga`: esses itens **não** entram.
3. `Avisos`: `FALTA peso` quer dizer que o frete vai ser calculado com 300 g e 15x15x15.
4. A lista do que será feito, com os preços.
5. Linhas `continua DESLIGADO`: o produto já está na loja desligado e **não será tocado** (pode
   ter sido a lojista que desligou). Ver abaixo, em "Quando para no meio".
6. A última linha começa com `SIM`.

## 5. Gravar

O mesmo comando do ensaio, com `--gravar` no fim:

```powershell
node scripts\frota\carregar-catalogo.mjs --lista "$env:USERPROFILE\Documents\catalogos\minha-loja\lista.json" --ref abcdefghijklmnopqrst --assinatura COLE_A_ASSINATURA_APROVADA --gravar
```

Cada produto entra desligado e só aparece na vitrine depois de conferidas as fotos e a grade.

## 6. Conferir a vitrine

Abra o domínio da loja (recarregue duas vezes se o app já estava instalado) e confira: a quantidade
de produtos, o preço de pelo menos três deles contra a página aprovada, uma foto e uma grade.

## Quando para no meio

| Resposta | O que fazer |
|---|---|
| `INCERTO` (conexão caiu, loja respondeu erro) | Rode o ensaio de novo: ele mostra o que falta. Depois grave. Repetir não duplica. |
| `continua DESLIGADO` depois de uma carga interrompida | Confirme que ninguém desligou o produto de propósito. Rode o ensaio e depois o `--gravar` com `--ligar-desligados 4,7` (os números dos cartões que devem ligar). |
| `a lista (ou uma foto) mudou depois da aprovação` | Algo foi alterado na pasta. Refaça o passo 3 e peça nova aprovação. |
| `na loja X, na lista Y` | Alguém editou o produto no painel. O carregador não sobrescreve: acerte um dos dois lados. |
| `a loja já tem um produto fora deste lote` (a resposta é `NÃO`) | Há cadastro feito à mão numa loja sem entrega concluída. O carregador não entra; o resto é pelo painel. |
| `a loja já tem pedido` (a resposta é `NÃO`) | Loja já vendendo: o resto é pelo painel. |
| `Ficam de FORA porque a lojista já tem no painel` | Loja entregue: esses itens ela já cadastrou. Se forem produtos diferentes com o mesmo nome, cadastre o da lista pelo painel. |
| `a autorização ... caiu` ou `não tem refresh no cofre` | Rode o passo `autorizar` de [ligar loja nova](ligar-loja-nova.md). |

Não rode duas gravações ao mesmo tempo na mesma loja.

## Desfazer

O carregador não apaga nada. Para tirar um produto da vitrine, desligue-o no painel da loja: rodar
o carregador de novo não o religa. **Só `--ligar-desligados` com o número do cartão religa**, e
apenas os números escritos ali; o ensaio com a mesma opção mostra quais, nas linhas
`vai LIGAR na vitrine`. Com o produto apagado no painel, o carregador passa a recusar aquela lista.
