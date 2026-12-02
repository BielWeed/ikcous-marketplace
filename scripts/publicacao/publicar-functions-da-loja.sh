#!/usr/bin/env bash
# Publica edge functions numa loja ASSINANTE — o corpo dos passos de
# .github/workflows/publicar-functions.yml, num arquivo só.
#
# MUDANÇA DE LUGAR (01/12/2026, T1-bis do plano E2 "um disparo por versão",
# achado B1 do crítico de desenho): até 6ec20ff56 estes corpos eram os `run:`
# dos passos do workflow. O job da frota (transporte local) precisa publicar
# pelo MESMO código — a lista fechada da loja cliente, o veto à
# send-order-whatsapp, o registro do "No ar ANTES" (o desfazer), a prova
# somente leitura do dinheiro ANTES do primeiro deploy e o deploy um nome por
# vez —, nunca por um `supabase functions deploy` cru. Os corpos vieram SEM
# mudança de lógica, só o recuo; cada passo do workflow chama a SUA etapa com
# o MESMO `env:` e o MESMO `if:` de antes, e o workflow segue com os mesmos
# passos, na mesma ordem.
#
# USO (da RAIZ do repositório, o diretório do checkout no runner):
#   bash scripts/publicacao/publicar-functions-da-loja.sh <etapa>
# Etapas, cada uma o corpo de UM passo do workflow, com as variáveis dele:
#   alvo              "Resolve o projeto e valida os nomes" (TODA loja, também
#                     IKCOUS, loja e sandbox): PROJETO, PEDIDAS, EXPECTED_SHA,
#                     GITHUB_SHA; grava ref/segredo/nomes/modo em GITHUB_OUTPUT.
#   conferir-segredo  "Confere o segredo da loja assinante": SUPABASE_ACCESS_TOKEN, SEGREDO.
#   no-ar-antes       "Lista o que está no ar ANTES na loja assinante":
#                     SUPABASE_ACCESS_TOKEN, REF; grava em GITHUB_STEP_SUMMARY.
#   prova             "Prova somente leitura do banco da loja assinante antes
#                     de publicar": SUPABASE_ACCESS_TOKEN, PROJETO.
#   publicar          "Publica loja assinante, uma function por vez":
#                     SUPABASE_ACCESS_TOKEN, REF, NOMES.
#   publicado         "Lista o que ficou publicado na loja assinante":
#                     SUPABASE_ACCESS_TOKEN, REF; grava em GITHUB_STEP_SUMMARY.
#   loja              a sequência INTEIRA da loja assinante, para quem não é o
#                     runner (o job da frota): as etapas acima, na ordem dos
#                     passos, cada uma num bash próprio e com SÓ as variáveis do
#                     passo correspondente (ver sequencia_da_loja). Entrada:
#                     PROJETO, PEDIDAS, EXPECTED_SHA, GITHUB_SHA,
#                     SUPABASE_ACCESS_TOKEN (o token DA loja) e
#                     GITHUB_STEP_SUMMARY (o arquivo do registro do ANTES e do
#                     depois: sem ele a etapa no-ar-antes falha e nada é
#                     publicado). O `supabase` (CLI 3.0.0, o do setup-cli do
#                     workflow) já tem de estar no PATH.
# Etapa desconhecida: saída 2, nada roda. Qualquer recusa ou falha de etapa:
# a saída dela (1, ou o código do comando que falhou), e as seguintes não rodam.
#
# SHELL: o workflow não declara `shell:`, então o runner roda cada `run:` com
# `bash -e {0}`. Aqui, idem: `set -e` antes de chamar a etapa, e o
# `set -euo pipefail` do próprio corpo, onde ele já existia.
#
# Testado por tests/publicacao_publicar_functions_da_loja_test.ts (o arquivo
# rodando de verdade, com `supabase` e prova falsos, e o CONTROLE: o workflow
# de hoje com cada chamada trocada pelo corpo da etapa é o de 6ec20ff56) e por
# tests/ci_publicar_functions_test.ts (que mede o workflow assim expandido).
# scripts/frota/functions-da-loja.mjs lê daqui a lista fechada (o `case` da
# etapa alvo). Entre os marcadores CORPO … INICIO/FIM, só o corpo movido:
# comentário novo vai fora deles.

etapa_alvo() {
  # CORPO alvo INICIO
  set -euo pipefail
  # Loja desconhecida PARA aqui (a mensagem sai do próprio comando, que não
  # é chamado dentro de $( ), antes de qualquer segredo). Depois disso as
  # leituras abaixo não podem falhar.
  node scripts/frota/lojas.cjs validar "$PROJETO"
  REF="$(node scripts/frota/lojas.cjs ref "$PROJETO" --functions)"
  SEGREDO="$(node scripts/frota/lojas.cjs campo "$PROJETO" segredoDoToken)"
  NOMEADAS="$(node scripts/frota/lojas.cjs campo "$PROJETO" functionsNomeadas)"
  CLIENTE=nao
  if [ "$(node scripts/frota/lojas.cjs campo "$PROJETO" classe)" = "assinante" ]; then CLIENTE=sim; fi
  if [ "$CLIENTE" = "sim" ]; then
    if ! [[ "$EXPECTED_SHA" =~ ^[a-fA-F0-9]{40}$ ]] || [ "${EXPECTED_SHA,,}" != "${GITHUB_SHA,,}" ]; then
      echo "::error::Loja cliente ($PROJETO) exige expected_sha completo e igual ao GITHUB_SHA do run"; exit 1
    fi
  fi
  if [ "$(echo "$PEDIDAS" | tr -d '[:space:]')" = "cobranca" ]; then
    PEDIDAS="criar-pagamento webhook-mercadopago reconciliar-pagamentos estornar-pagamento credenciais-mercado-pago"
  fi
  # MODO SÓ LISTAR (só ikcous-publicada): `functions` exatamente
  # "listar" mede o que está no ar ANTES de decidir a lista de deploy.
  # Só `supabase functions list`; nenhum deploy (o expected_sha acima
  # continua exigido). Nas outras lojas "listar" segue o caminho de
  # sempre (e é recusado: não existe supabase/functions/listar).
  MODO=publicar
  if [ "$PROJETO" = "ikcous-publicada" ] && [ "$(echo "$PEDIDAS" | tr -d '[:space:]')" = "listar" ]; then
    MODO=listar
    PEDIDAS=""
  fi
  NOMES=""
  for n in $(echo "$PEDIDAS" | tr ',' ' '); do
    if ! [[ "$n" =~ ^[a-z][a-z0-9-]+$ ]]; then
      echo "::error::nome inválido: '$n' (só letras minúsculas, dígitos e hífen)"; exit 1
    fi
    if [ "$n" = "send-order-whatsapp" ]; then
      echo "::error::send-order-whatsapp foi despublicada em 11/08/2026 e não volta (DEPLOYMENT.md §2)"; exit 1
    fi
    if [ "$CLIENTE" = "sim" ]; then
      case "$n" in
        criar-pagamento|webhook-mercadopago|reconciliar-pagamentos|estornar-pagamento|credenciais-mercado-pago) ;;
        send-order-confirmation|calculate-shipping|notify-new-order|send-otp-email|melhor-envio-etiqueta|send-push|credenciais-email|auth-send-email)
          # `functionsNomeadas` do cadastro: hoje true só na ikcous-publicada e
          # na savy; loja nova nasce com a decisão escrita no lojas.json.
          if [ "$NOMEADAS" != "true" ]; then
            echo "::error::Loja cliente ($PROJETO) só admite as cinco Functions financeiras (as outras oito nomeadas só sobem na IKCOUS e na Savy)"; exit 1
          fi ;;
        *) echo "::error::Loja cliente ($PROJETO) só admite as cinco Functions financeiras (mais as oito nomeadas: send-order-confirmation, calculate-shipping, notify-new-order, send-otp-email, melhor-envio-etiqueta, send-push, credenciais-email e auth-send-email, só na IKCOUS e na Savy)"; exit 1 ;;
      esac
    fi
    if [ ! -f "supabase/functions/$n/index.ts" ]; then
      echo "::error::não existe supabase/functions/$n/index.ts"; exit 1
    fi
    case " $NOMES " in
      *" $n "*) ;;
      *) NOMES="${NOMES:+$NOMES }$n" ;;
    esac
  done
  if [ -z "$NOMES" ] && [ "$MODO" != "listar" ]; then
    echo "::error::nenhuma function informada"; exit 1
  fi
  echo "Projeto: $PROJETO ($REF)"
  echo "Functions: $NOMES (modo: $MODO)"
  echo "ref=$REF" >> "$GITHUB_OUTPUT"
  echo "segredo=$SEGREDO" >> "$GITHUB_OUTPUT"
  echo "nomes=$NOMES" >> "$GITHUB_OUTPUT"
  echo "modo=$MODO" >> "$GITHUB_OUTPUT"
  # CORPO alvo FIM
}

etapa_conferir_segredo() {
  # CORPO conferir-segredo INICIO
  if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
    echo "::error::segredo $SEGREDO ausente no repositório"; exit 1
  fi
  # CORPO conferir-segredo FIM
}

etapa_no_ar_antes() {
  # CORPO no-ar-antes INICIO
  set -euo pipefail
  if ! LISTA="$(supabase functions list --project-ref "$REF")"; then
    echo "::error::não deu para listar o que está no ar em $REF ANTES do deploy; sem esse registro não há desfazer, então nada foi publicado nesta loja"
    exit 1
  fi
  {
    echo "## No ar ANTES em \`$REF\`"
    echo
    echo '```'
    printf '%s\n' "$LISTA"
    echo '```'
  } | tee -a "$GITHUB_STEP_SUMMARY"
  # CORPO no-ar-antes FIM
}

etapa_prova() {
  # CORPO prova INICIO
  node scripts/publicacao/verificar-pagamentos-ikcous.cjs --loja "$PROJETO"
  # CORPO prova FIM
}

etapa_publicar() {
  # CORPO publicar INICIO
  set -euo pipefail
  for n in $NOMES; do
    echo "::group::supabase functions deploy $n --project-ref $REF"
    supabase functions deploy "$n" --project-ref "$REF" --yes
    echo "::endgroup::"
  done
  # CORPO publicar FIM
}

etapa_publicado() {
  # CORPO publicado INICIO
  set -euo pipefail
  {
    echo "## Publicado em \`$REF\`"
    echo
    echo '```'
    supabase functions list --project-ref "$REF"
    echo '```'
  } | tee -a "$GITHUB_STEP_SUMMARY"
  # CORPO publicado FIM
}

# A sequência da loja assinante fora do runner. Espelha o workflow: cada
# etapa é um processo bash novo (como cada passo), e o ambiente de cada uma é
# o do processo MENOS as variáveis de passo que o `env:` daquele passo não
# tem, MAIS as que ele tem — a etapa alvo, que lê a entrada de quem disparou,
# nunca vê o token; a prova não vê REF/NOMES; o deploy não vê PROJETO/PEDIDAS.
# As saídas do alvo (ref, segredo, nomes, modo) voltam por um GITHUB_OUTPUT
# próprio, como os `steps.alvo.outputs` do workflow. A prova só roda fora do
# modo `listar` (o `if:` do passo; na assinante o alvo nunca devolve listar).
# IKCOUS, loja e sandbox têm passos próprios no workflow (o `if:` dos passos
# da assinante as exclui): aqui são recusadas antes de qualquer leitura.
sequencia_da_loja() {
  set -euo pipefail
  case "${PROJETO:-}" in
    ikcous-publicada | loja | sandbox)
      echo "::error::$PROJETO tem passos próprios no workflow; esta sequência é só a da loja assinante"
      exit 1
      ;;
  esac
  SAIDA_DO_ALVO="$(mktemp)"
  trap 'rm -f "$SAIDA_DO_ALVO"' EXIT
  env -u SUPABASE_ACCESS_TOKEN -u SEGREDO -u REF -u NOMES \
    GITHUB_OUTPUT="$SAIDA_DO_ALVO" bash "$0" alvo
  ALVO_REF=""
  ALVO_SEGREDO=""
  ALVO_NOMES=""
  ALVO_MODO=""
  while IFS= read -r linha; do
    case "$linha" in
      ref=*) ALVO_REF="${linha#ref=}" ;;
      segredo=*) ALVO_SEGREDO="${linha#segredo=}" ;;
      nomes=*) ALVO_NOMES="${linha#nomes=}" ;;
      modo=*) ALVO_MODO="${linha#modo=}" ;;
    esac
  done <"$SAIDA_DO_ALVO"
  if [ -z "$ALVO_REF" ] || [ -z "$ALVO_SEGREDO" ] || [ -z "$ALVO_MODO" ]; then
    echo "::error::a etapa alvo terminou sem ref, segredo ou modo; nada foi publicado"
    exit 1
  fi
  env -u PROJETO -u PEDIDAS -u EXPECTED_SHA -u REF -u NOMES \
    SEGREDO="$ALVO_SEGREDO" bash "$0" conferir-segredo
  env -u PROJETO -u PEDIDAS -u EXPECTED_SHA -u SEGREDO -u NOMES \
    REF="$ALVO_REF" bash "$0" no-ar-antes
  if [ "$ALVO_MODO" != "listar" ]; then
    env -u PEDIDAS -u EXPECTED_SHA -u SEGREDO -u REF -u NOMES \
      bash "$0" prova
  fi
  env -u PROJETO -u PEDIDAS -u EXPECTED_SHA -u SEGREDO \
    REF="$ALVO_REF" NOMES="$ALVO_NOMES" bash "$0" publicar
  env -u PROJETO -u PEDIDAS -u EXPECTED_SHA -u SEGREDO -u NOMES \
    REF="$ALVO_REF" bash "$0" publicado
}

set -e
case "${1:-}" in
  alvo) etapa_alvo ;;
  conferir-segredo) etapa_conferir_segredo ;;
  no-ar-antes) etapa_no_ar_antes ;;
  prova) etapa_prova ;;
  publicar) etapa_publicar ;;
  publicado) etapa_publicado ;;
  loja) sequencia_da_loja ;;
  *)
    echo "::error::uso: bash scripts/publicacao/publicar-functions-da-loja.sh <alvo|conferir-segredo|no-ar-antes|prova|publicar|publicado|loja>"
    exit 2
    ;;
esac
