---
description: Prepara e valida um release do Core (bump, build, PWA, CSP, autorização)
argument-hint: [patch|minor|major]
---

# Release do Core — parte: ${ARGUMENTS:-patch}

## 0. Dia do trem (antes de tudo)
Backend (migration, edge function, mudança de banco — o que roda em CADA loja) só sai na **terça ou na quinta**; telas (só front) saem todo dia. Regra em `AGENTS.md`, "Deploy e logs".
1. **A release leva migration ou edge function?** Compare a release anterior com o topo, sem os `rollback-manual*` (não vão ao ar):
   ```
   git diff --name-only <release anterior> <topo> -- supabase/migrations supabase/functions ':!**/rollback-manual*'
   ```
   Saída vazia: não leva backend, siga para o passo 1.
2. **Se leva: é terça ou quinta?** Se for, siga.
3. **Se não é dia do trem**, só sai com a exceção de dinheiro ou segurança, com o motivo escrito na nota da release e no PR. Sem esse motivo escrito, não sai.

## 1. Gate completo (antes de qualquer bump)
```
npx biome check .
npx tsc -b
npx eslint . --quiet
npm run build
npx size-limit
npx knip
```
- `npm run build` (~37s) é o gate definitivo: roda `npx tsc -b` + vite + PWA.
- `npx size-limit` **só vale logo após o build** — ele lê `dist/assets/*.js` do disco e reporta número falso se o dist for antigo. Limites: 800 kB JS / 100 kB CSS (hoje ~614 kB / ~27 kB).
- `npx knip` pega view registrada pela metade / export órfão.
- Compare com o baseline vermelho conhecido (eslint 7 erros + 534 warnings, biome 17 erros): o critério é não ter piorado.

## 2. Checagens específicas desta base
- **Origem externa nova** (fonte, CDN, imagem, endpoint): precisa estar no CSP de `vercel.json` (`connect-src`/`img-src`/`font-src`...). Funciona em `npm run dev` e **falha silenciosamente em produção** se faltar. Lembre que `vercel.json` **não** é clonado nem sincronizado — cada cliente precisa da correção à mão.
- **Variável de ambiente nova**: adicionar ao `.env.example` no mesmo commit (é o arquivo que vira o `.env` do próximo clone) e às env vars da Vercel.
- **Texto visível novo**: nada de "IKCOUS"/"Monte Carmelo" literal — use `branding.appName`/`branding.companyName` ou `config.*` do StoreContext.
- **Mexeu em `src/sw/sw.ts` ou no PWA**: teste em build de produção, nunca em dev (`devOptions.enabled: false`):
  ```
  npm run build && npm run preview      # http://localhost:4173
  ```
  No console do preview: `await caches.keys()` deve sobrar apenas `app-cache-<versão>` e `supabase-images-cache`. Cache novo tem que entrar no allowlist do `activate` (`src/sw/sw.ts:57-58`) ou é apagado no próximo deploy.
- **Mexeu em schema**: `src/types/database.types.ts` regerado via Supabase MCP e `npx tsc -b` limpo.

## 3. Bump de versão — pelo manager, nunca à mão
De dentro de `manager-claude/`:
```
python cli.py bump Original --part ${ARGUMENTS:-patch}
```
Isso escreve `package.json`; a versão de runtime (`__APP_VERSION__`) é derivada no build em `vite.config.ts:42-46` no formato `<pkg.version>-sha.<7>` ou `-build.<5>`. Não edite constante de versão no código, nem `public/version.json` (é fóssil: quem vale é o `dist/version.json` gerado pelo `pwaVersionPlugin`).

**`store_config.min_app_version`**: a comparação (`isOlderThan`, `src/hooks/useUpdateCheck.ts:32-41`) é por NÚCLEO SEMVER (major.minor.patch) — o mesmo parser (`partesDoNucleoSemver`, `@/lib/versao-do-servidor`) que a tela usa para exibir versão, não igualdade estrita contra `__APP_VERSION__`. Preencha `min_app_version` com o SEMVER PURO da versão mínima exigida (ex.: `1.35.0`) — é o que o parser espera; o sufixo de build (`-sha.<7>`/`-build.<5>`) do `__APP_VERSION__` não faz sentido aí. Formato ilegível ou núcleo igual nunca dispara purge (`useUpdateCheck.ts:30-31`, fail-open de propósito). E existe trava anti-loop: se o purge obrigatório já rodou `MAX_MANDATORY_PURGES = 2` vezes para a mesma versão exigida e o cliente continua desatualizado, `checkMandatoryUpdate` desiste e para de tentar (`useUpdateCheck.ts:44-47,257-266`) — não é purga infinita a cada boot. Prova: `tests/front/portao-de-versao-fail-open.test.ts`.

## 4. Deploy e verificação
- Banco e edge functions da frota (antes do front): `node scripts/frota/orquestrar-release.mjs --sha <sha40> --deployment <dpl_...> --saida "<pasta absoluta fora do repositório>"` — canário (IKCOUS) sozinho, depois a Savy pelo caminho antigo, e as lojas da org num ÚNICO disparo de `frota.yml` (1, 3 ou 300 lojas = 1 disparo; o desfecho vai em `frota-job.md` na pasta). Para no primeiro problema e **nunca promove** (promover é o passo 4, à mão).
  - Flags: `--sem-job` = o caminho antigo inteiro (nenhum `frota.yml`); `--canario-prova <id>` quando o diário (o `diario.json` da pasta de saída, onde o comando anota cada passo disparado) não tem o run que provou o canário; `--resolucoes` é só do DONO (nunca da hub nem de agente) e só resolve passo incerto à mão (o formato, com o jeito certo de escrever no PowerShell 5.1, está no exemplo de `--resolucoes` do runbook `docs/runbooks/producao-unica-fonte.md`; o motivo fica visível na página do run: nunca ponha segredo nele); `--depois-do-canario` depois da conferência do login.
  - Códigos de saída: 0 pronta; 1 parou (ver `resumo.md` e `frota-job.md`); 2 argumento, pré-checagem, ou entrada/restauração recusada pelo job (`RERUN_SEM_ARTEFATO`, `OUTRO_FROTA_ATIVO`, empates: a saída é um COMMIT NOVO na base, NUNCA `gh run delete`, que apaga a prova); 3 incerto (conferir o Actions antes de rodar de novo; `LOJAS_SEM_PROVA` = lojas que o job não provou, conferir com `--sem-job`); 4 pausa depois do canário (login: conferir e rodar com `--depois-do-canario`); 5 suspeita de vazamento de segredo (avisar o dono ANTES de qualquer outra coisa).
  - Regras do job: não cancele o `frota.yml` (para parar, crie a tag `frota-parar-<12 primeiros do sha>`); durante ele nenhum `aplicar-migrations`/`publicar-functions`/`conferir-banco-da-loja` (job `ledger`) começa; segure o topo do ramo base até o `--promover`. Antes da primeira loja da org entrar no job, o DONO cria o environment `cofre-das-lojas` (restrito ao ramo base) e grava nele o segredo `SUPABASE_ACCESS_TOKEN_LOJAS`, e a org precisa de `slug` em `scripts/frota/org-central.json` (hoje `null` = tudo pelo caminho antigo).
  - Passo 3 de `docs/runbooks/producao-unica-fonte.md` tem o texto inteiro (inclusive "ANTES DE CRESCER").
- Deploy pela Vercel (projeto do Core).
- Após publicar, confira em produção: `dist/version.json` novo, `sw.js` mudou de bytes (se não mudar, o modal de update não aparece para ninguém, por mais broadcast que se dispare), e uma navegação com F5 em rota profunda (o rewrite SPA de `vercel.json`).

## 5. Registrar a autorização
Rode `/autorizacao` para gerar `projects/authorizations/auth_<data>_<slug>.md` descrevendo o que mudou e os passos manuais que o sync não faz (migration, CSP, env var, npm install).

## 6. Propagar aos clientes (opcional, um por vez)
De `manager-claude/`:
```
python cli.py diff "SR Tudo10"
python cli.py sync "SR Tudo10" --dry-run
```
Revise o diff arquivo a arquivo antes de aplicar. **Vigie especialmente** `public/branding/logo.svg`, `public/favicon.svg`, `public/icons/*`, `public/apple-touch-icon.png`, `public/og-image.png`, `public/sitemap.xml` e `public/google*.html`: eles são específicos do cliente mas **não estão** na lista de proteção do sync — sincronizar sem revisar sobrescreve a marca do cliente pela do Core. `middleware.ts` também tem "IKCOUS" hardcoded e é propagado.
