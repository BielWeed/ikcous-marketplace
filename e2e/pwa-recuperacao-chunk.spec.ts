import { expect, test } from "@playwright/test";
import {
  esperarServiceWorkerControlando,
  esperarServiceWorkerEmEspera,
} from "./pwa-esperas";
import {
  PRODUTO_ROUPAS,
  URL_DO_SERVIDOR,
  abrirLojaPwa,
  cachesDepoisDaTroca,
  contarBoots,
  esperarBootLimpo,
  lerBoots,
  lerCachesDoApp,
} from "./pwa-kit";

/**
 * CRITÉRIO (c) do despacho CI-PWA: RECUPERAÇÃO DE CHUNK (#565).
 *
 * Reprodução fiel do caso real: uma aba viva rodando o build v1; um deploy
 * novo entra no ar; o chunk que a aba pede NÃO EXISTE mais no servidor
 * (hash velho sumido). O que a casa promete (src/lib/recuperacao-chunk.ts):
 * o canal global de erro engaja a ESCADA — 1º degrau é o ciclo NATURAL do
 * service worker (update() → waiting novo → SKIP_WAITING → controllerchange
 * → reload), e quem cura o mismatch é o SW novo assumindo, nunca o cache
 * vazio. O pendurar do dono (tela "Recuperando o aplicativo" eterna) é o
 * que NÃO pode acontecer.
 *
 * O chunk vítima é um `assets/Admin*.js`: lazy, sob demanda — o boot não o
 * pede, então o desenho do teste isola o erro num único import() natural.
 */

test("aba velha com chunk sumido se recupera sozinha pelo ciclo do service worker", async ({
  page,
  request,
}) => {
  await request.post(`${URL_DO_SERVIDOR}/__pwa__/resetar`, {
    data: { dist: "dist-v1" },
  });
  await contarBoots(page);

  // Boot v1 com SW ativo e precache da versão.
  await abrirLojaPwa(page);
  // O install abre o cache antes de baixar tudo. Só simula o deploy quando
  // a v1 terminou de instalar e assumiu esta aba, sem derrubar o seu precache.
  await esperarServiceWorkerControlando(page, expect);
  const nomeCacheV1 = await page.evaluate(async () => {
    const nomes = (await caches.keys()).filter((n) =>
      n.startsWith("app-cache-"),
    );
    return nomes[0] ?? "";
  });
  expect(nomeCacheV1, "precache da v1 existia antes do incidente").toContain(
    "app-cache-",
  );

  // O deploy: dist-v2 entra no ar e o chunk escolhido SOME dele.
  const arquivos = await request.get(`${URL_DO_SERVIDOR}/__pwa__/arquivos`);
  const lista = (await arquivos.json()).arquivos as string[];
  await request.post(`${URL_DO_SERVIDOR}/__pwa__/trocar`, {
    data: { dist: "dist-v2" },
  });
  const arquivosV2 = await request.get(`${URL_DO_SERVIDOR}/__pwa__/arquivos`);
  const listaV2 = (await arquivosV2.json()).arquivos as string[];
  const respostaV2 = await request.get(`${URL_DO_SERVIDOR}/version.json`);
  const { version: versaoV2 } = (await respostaV2.json()) as {
    version: string;
  };
  const alvo = lista.find(
    (arquivo) =>
      /^\/assets\/Admin.*\.js$/.test(arquivo) && !listaV2.includes(arquivo),
  );
  if (!alvo)
    throw new Error("Falta um chunk Admin exclusivo da v1 para o incidente.");
  // Nunca esconder um arquivo necessário ao precache da versão nova.
  expect(listaV2).not.toContain(alvo);
  await request.post(`${URL_DO_SERVIDOR}/__pwa__/esconder`, {
    data: { arquivo: alvo },
  });

  // No caso real (#565) o poll do useUpdateCheck (a cada 3 min na aba aberta)
  // já deixou o SW novo WAITING antes do erro acontecer. Mesmo gesto aqui:
  // update() e espera o waiting nascer — é o estado do mundo quando o chunk
  // falha para o usuário de verdade.
  await page.evaluate(async () => {
    const registro = await navigator.serviceWorker.getRegistration();
    await registro?.update();
  });
  await esperarServiceWorkerEmEspera(page, expect);

  // Admin*.js fica fora do precache (vite.config.ts). O incidente só é
  // válido se o lazy também não foi guardado em runtime; não apagar nada
  // para fabricar a condição nem enfraquecer o install da versão nova.
  const alvoEmCache = await page.evaluate(
    async (arquivo) => (await caches.match(arquivo)) !== undefined,
    alvo,
  );
  expect(alvoEmCache, "o chunk antigo não está em nenhum cache").toBe(false);
  // Contexto novo: nenhum engajamento pode anteceder o import que falha.
  const guardasAntes = await page.evaluate(() =>
    Object.keys(localStorage).filter((chave) =>
      chave.startsWith("pwa_chunk_recovery:"),
    ),
  );
  expect(guardasAntes, "não havia recuperação antes do incidente").toEqual([]);
  const respostaDoChunk = page.waitForResponse(
    (resposta) => resposta.url() === `${URL_DO_SERVIDOR}${alvo}`,
  );

  // A aba v1 pede o chunk que sumiu — um import() dinâmico real, lançado
  // FORA da promessa do evaluate para virar unhandledrejection DA PÁGINA,
  // exatamente o canal que o main.tsx instala no boot. O caminho é o da
  // lista do servidor ("/assets/…"): o import resolve contra a origem.
  await page.evaluate((arquivo) => {
    setTimeout(() => {
      void import(arquivo);
    }, 0);
  }, alvo);
  expect((await respostaDoChunk).status(), "o import real recebeu o 404").toBe(
    404,
  );

  // A escada engajou: a página RECARREGA SOZINHA (ciclo do SW — controllerchange
  // → reload) sem nenhuma interação do teste.
  await expect
    .poll(
      async () => {
        try {
          return await lerBoots(page);
        } catch {
          return 0; // contexto morrendo no reload: tenta de novo
        }
      },
      { timeout: 30_000, message: "a página recarregou sozinha" },
    )
    .toBeGreaterThan(1);

  // E o boot de depois do reload é limpo — a tela do dono NÃO fica presa. O
  // boot limpo sozinho aceita QUALQUER coisa montada no #root, inclusive a
  // tela de recuperação do GlobalErrorBoundary: por isso a prova é o CATÁLOGO
  // na tela e a tela de recuperação ("Recuperando o aplicativo", o texto
  // ATUAL — o antigo "Atualizando o Aplicativo" não existe mais e a conferência
  // com ele nunca podia falhar) com contagem ZERO.
  await esperarBootLimpo(page);
  await expect(
    page.getByText(PRODUTO_ROUPAS, { exact: false }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Recuperando o aplicativo" }),
  ).toHaveCount(0);

  // Estado da escada: os registros por versão nasceram após o incidente
  // (1 = ciclo do SW, 2 = purge seletivo). O legado não é gravado nem usado aqui.
  const guardados = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((chave) => chave.startsWith("pwa_chunk_recovery:"))
      .map((chave) => ({ chave, guardado: localStorage.getItem(chave) })),
  );
  expect(guardados.length, "a escada de recuperação engajou").toBeGreaterThan(
    0,
  );
  for (const { chave, guardado } of guardados) {
    expect(guardado, "o registro da recuperação não está vazio").toBeTruthy();
    const estado = JSON.parse(guardado ?? "{}") as {
      versao?: string;
      count?: number;
    };
    expect(typeof estado.versao).toBe("string");
    expect(estado.versao).toBeTruthy();
    expect(chave).toBe(`pwa_chunk_recovery:${estado.versao}`);
    expect(Number.isInteger(estado.count)).toBe(true);
    expect(estado.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(estado.count ?? 0).toBeLessThanOrEqual(2);
  }

  // controllerchange pode anteceder o fim do activate (claim e purga são
  // concorrentes). Aguarda o ativo concluir antes de conferir a limpeza.
  await esperarServiceWorkerControlando(page, expect);
  // Quem assumiu foi o SW NOVO (app rodando sobre v2): o activate dele se
  // marca como ativo e poda o cache da v1 para `/assets/`.
  const nomeCacheV2 = `app-cache-${versaoV2}`;
  await expect
    .poll(() => lerCachesDoApp(page, nomeCacheV1, nomeCacheV2), {
      timeout: 30_000,
    })
    .toEqual(cachesDepoisDaTroca(nomeCacheV1, nomeCacheV2));

  // E o que a escada promete NÃO apagar sobreviveu (aceite 7 da issue #92):
  // a ficha da loja em cache está de pé para o fallback offline.
  const identidadeViva = await page.evaluate(() =>
    caches.has("ikcous-identidade"),
  );
  expect(identidadeViva).toBe(true);
});
