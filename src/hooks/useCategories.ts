import { useSyncListener } from "@/hooks/useDataVault";
import { publicarMudancaDeCategoria } from "@/lib/avisos-de-categoria";
import { compararNomes } from "@/lib/comparar-nomes";
import { DataVault } from "@/lib/dataVault";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import {
  ErroDeCategoria,
  type ResultadoDoApagar,
  type ResultadoDoRenome,
  erroDoNomeDaCategoria,
  erroDoNomeReservado,
  lerResultadoDoApagar,
  lerResultadoDoRenome,
  mensagemDaFalhaDeCategoria,
  slugDaCategoria,
} from "@/lib/gestao-de-categorias";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import type { Category } from "@/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
// Prazo da ESPERA da tela numa gravação de categoria (mesmos 20 s das demais
// gravações do painel). Rede pendurada conecta e não responde: sem prazo a folha
// de Gerenciar categorias ficava em "Salvando…/Apagando…" com todos os botões
// apagados, e só reabrir a folha destravava. O prazo só encerra a espera — o
// servidor pode ter gravado —, por isso a frase NÃO diz "nada foi mudado": diz
// que não se sabe e manda conferir a lista.
const PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS = 20_000;
const semRespostaDaCategoria = (oQue: string) =>
  `Sem resposta da rede. Não sabemos se ${oQue}. Confira na lista antes de tentar de novo.`;

// Pode ser uma categoria ESCONDIDA da loja (não aparece na escolha do produto):
// a frase não manda "usar a que já existe" como se ela estivesse à vista.
const MENSAGEM_CATEGORIA_JA_EXISTE =
  "Já existe uma categoria com esse nome (ou muito parecido), talvez escondida da loja. Veja em Organizar categorias ou escolha outro nome.";

/**
 * Em ordem de nome, a MESMA régua da tela Gerenciar categorias. O cofre do
 * aparelho devolve os registros em ordem de uuid; só a consulta de rede vinha
 * em ordem de nome, e os botões de categoria mudavam de lugar sozinhos depois
 * de uma sincronização ou sem internet. Devolve uma cópia: nunca mexe na lista
 * que veio.
 */
export function ordenarCategorias(lista: readonly Category[]): Category[] {
  return [...lista].sort(
    (a, b) =>
      compararNomes(a.name, b.name) ||
      a.name.localeCompare(b.name, "pt-BR") ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// Module-level cache to persist data across component mounts
let globalCategoriesCache: Category[] | null = null;
let categoriesFetchPromise: Promise<Category[]> | null = null;
let geracaoDaLeitura = 0;
let lastCategoriesFetchTime = 0;
const FETCH_THROTTLE = 60000; // 1 minute throttle for network checks

/** A lista que já está em memória (nenhum pedido): quem só quer DESENHAR a categoria a lê daqui. */
export function categoriasEmMemoria(): Category[] | null {
  return globalCategoriesCache;
}

// Cada tela que lê as categorias tem a SUA cópia (a lista de produtos, o
// formulário do produto, banners, devolução). Renomear, esconder ou apagar numa
// delas precisa chegar nas outras NA HORA, sem esperar o Realtime nem o
// minuto de espera da releitura: as telas ficam montadas por baixo uma da outra.
const ouvintesDeMudanca = new Set<() => void>();
function avisarMudancaDeCategorias() {
  for (const ouvinte of [...ouvintesDeMudanca]) ouvinte();
}

// Uma criação confirmada vale mais que qualquer leitura que COMEÇOU antes dela:
// essa leitura pode não conhecer a categoria nova e, ao chegar, a apagaria da
// tela, da memória e da cópia do aparelho. Sobe a geração (a leitura antiga cai
// no caminho "superada" e devolve a lista em memória, que já tem a nova) e solta
// a promessa em voo, para quem pegou carona nela não esperar por si mesma.
function descartarLeiturasEmVoo() {
  geracaoDaLeitura += 1;
  categoriesFetchPromise = null;
}

// ── Rede ruim na PRIMEIRA carga ──
// Sem nada na tela (nem cópia do aparelho), uma falha de rede deixava a
// vitrine sem filtros até a cliente recarregar a página. Agora: até
// ESPERAS_DAS_CATEGORIAS_MS.length novas tentativas automáticas (o tamanho da
// lista É o teto, não há laço), nova tentativa quando a rede volta (`online`)
// ou a aba volta a ficar visível, e SEMPRE um pedido em voo por vez. O estado
// de erro continua: o aviso sai quando as tentativas acabam. O estado fica no
// módulo (como o cache) porque várias telas podem usar o hook ao mesmo tempo
// e a nova tentativa tem de ser uma só.
const ESPERAS_DAS_CATEGORIAS_MS: readonly number[] = [1000, 2000, 4000];
// Rajada de eventos de rede (sinal piscando, aba trocando) não vira rajada de pedidos.
const MINIMO_ENTRE_RETOMADAS_MS = 3000;

interface InstanciaDoHook {
  receber: (lista: Category[]) => void;
  definirErro: (valor: boolean) => void;
  buscar: () => Promise<void>;
}

const instanciasMontadas = new Set<InstanciaDoHook>();
let tentativasAutomaticas = 0;
let timerDaNovaTentativa: ReturnType<typeof setTimeout> | null = null;
let falhouSemNadaNaTela = false;
let erroSemCategorias = false;
let ultimaConsultaEm = 0;

function atualizarErro(valor: boolean) {
  erroSemCategorias = valor;
  for (const instancia of instanciasMontadas) {
    instancia.definirErro(valor);
  }
}

function cancelarNovaTentativa() {
  if (timerDaNovaTentativa) {
    clearTimeout(timerDaNovaTentativa);
    timerDaNovaTentativa = null;
  }
}

// Uma consulta de retomada: só uma tela pergunta, e as outras recebem a lista.
async function consultarPelaPrimeiraInstancia() {
  if (globalCategoriesCache !== null || categoriesFetchPromise) return;
  const [primeira] = instanciasMontadas;
  if (!primeira) return;
  await primeira.buscar();
  const lista = globalCategoriesCache;
  if (lista !== null) {
    for (const instancia of instanciasMontadas) instancia.receber(lista);
  }
}

// Devolve `true` se há (ou já havia) uma nova tentativa agendada.
function agendarNovaTentativa(): boolean {
  const espera = ESPERAS_DAS_CATEGORIAS_MS.at(tentativasAutomaticas);
  if (espera === undefined || instanciasMontadas.size === 0) return false;
  if (timerDaNovaTentativa) return true;
  tentativasAutomaticas += 1;
  timerDaNovaTentativa = setTimeout(() => {
    timerDaNovaTentativa = null;
    void consultarPelaPrimeiraInstancia();
  }, espera);
  return true;
}

// A rede voltou ou a aba voltou a ficar visível: tenta já, com fôlego novo.
function retomarSeAindaFalta() {
  if (!falhouSemNadaNaTela || globalCategoriesCache !== null) return;
  if (document.visibilityState === "hidden") return;
  if (categoriesFetchPromise) return;
  if (Date.now() - ultimaConsultaEm < MINIMO_ENTRE_RETOMADAS_MS) return;
  cancelarNovaTentativa();
  tentativasAutomaticas = 0;
  atualizarErro(false);
  void consultarPelaPrimeiraInstancia();
}

function registrarInstancia(instancia: InstanciaDoHook) {
  if (instanciasMontadas.size === 0) {
    window.addEventListener("online", retomarSeAindaFalta);
    document.addEventListener("visibilitychange", retomarSeAindaFalta);
  }
  instanciasMontadas.add(instancia);
}

function removerInstancia(instancia: InstanciaDoHook) {
  instanciasMontadas.delete(instancia);
  if (instanciasMontadas.size === 0) {
    window.removeEventListener("online", retomarSeAindaFalta);
    document.removeEventListener("visibilitychange", retomarSeAindaFalta);
    cancelarNovaTentativa();
    tentativasAutomaticas = 0;
    erroSemCategorias = false;
  }
}

/** Conexão do cofre fechada (saída cancelada, outra aba)? Dublês de teste não
 * implementam `isClosed` e contam como abertos. */
function cofreFechado(vault: DataVault): boolean {
  return typeof vault.isClosed === "function" && vault.isClosed();
}

export function useCategories() {
  const vaultRef = useRef<DataVault | null>(null);
  const [categories, setCategories] = useState<Category[]>(
    globalCategoriesCache || [],
  );
  const [isLoading, setIsLoading] = useState(!globalCategoriesCache);
  const [erro, setErro] = useState(erroSemCategorias);

  // Persist to DataVault (non-blocking helper)
  const persistToVault = useCallback((items: Category[]) => {
    // Cofre fechado (saída da página cancelada, outra aba subiu a versão):
    // a conexão que o mount guardou está morta — reabre antes de gravar.
    if (vaultRef.current && cofreFechado(vaultRef.current)) {
      DataVault.init()
        .then((vault) => {
          vaultRef.current = vault;
          return vault.replaceAll("categories", items).then(() => {
            vault.setLastSync("categories");
          });
        })
        .catch(() => {});
      return;
    }
    vaultRef.current
      ?.replaceAll("categories", items)
      .then(() => {
        vaultRef.current?.setLastSync("categories");
      })
      .catch(() => {});
  }, []);

  // Load from DataVault on mount (instant, <5ms)
  useEffect(() => {
    let cancelled = false;
    const initVaultAndLoad = async () => {
      try {
        const vault = await DataVault.init();
        vaultRef.current = vault;
        if (!globalCategoriesCache) {
          const cached = ordenarCategorias(
            await vault.getAll<Category>("categories"),
          );
          // A rede pode ter respondido enquanto o disco estava lendo (vazio também vale).
          if (cached.length > 0 && !cancelled && !globalCategoriesCache) {
            globalCategoriesCache = cached;
            falhouSemNadaNaTela = false;
            tentativasAutomaticas = 0;
            cancelarNovaTentativa();
            atualizarErro(false);
            setCategories(cached);
            setIsLoading(false);
          }
        }
      } catch (err) {
        console.error("[useCategories] DataVault load failed:", err);
      }
    };
    initVaultAndLoad();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchCategories = useCallback(
    async (isSilent = false, forceRefresh = false) => {
      if (categoriesFetchPromise && !forceRefresh) {
        try {
          const data = await categoriesFetchPromise;
          setCategories(data);
          setIsLoading(false);
        } catch {
          /* fallback */
          // A consulta que esta tela pegou carona falhou: sem isto o
          // "carregando" ficava ligado para sempre.
          setIsLoading(false);
        }
        return;
      }

      const geracao = ++geracaoDaLeitura;
      try {
        if (!isSilent) {
          // Releitura explícita (ex.: "Tentar de novo") religa o fôlego do zero.
          cancelarNovaTentativa();
          tentativasAutomaticas = 0;
          atualizarErro(false);
          setIsLoading(true);
        }

        const queryPromise = (async () => {
          try {
            ultimaConsultaEm = Date.now();
            // Rede pendurada (aceita e nunca responde) sem prazo deixava a faixa
            // de categorias em esqueleto para sempre. Estourou = o mesmo caminho
            // de uma falha de rede (nova tentativa automática); a resposta tardia
            // da consulta abandonada não é lida por ninguém.
            let { data, error } = await aguardarComPrazo(
              Promise.resolve(
                supabase.from("categorias").select("*").order("nome"),
              ),
              PRAZO_DA_CONSULTA_DO_PAINEL_MS,
              erroDeConsultaSemResposta,
            );

            // select("*") funciona mesmo sem icone: a propriedade ausente
            // vira null no mapeamento abaixo. Este fallback é só defensivo se
            // a camada de consulta devolver erro explícito de coluna; não é o
            // caminho normal de um banco antigo. Erro de rede não vira vazio.
            if (
              error &&
              ["42703", "PGRST204"].includes(error.code) &&
              /icone/i.test(error.message)
            ) {
              const antiga = await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("categorias")
                    .select("id,nome,slug,descricao,ativo,created_at")
                    .order("nome"),
                ),
                PRAZO_DA_CONSULTA_DO_PAINEL_MS,
                erroDeConsultaSemResposta,
              );
              error = antiga.error;
              data =
                antiga.data?.map((item) => ({
                  ...item,
                  icone: null,
                  icone_forma: null,
                })) ?? null;
            }
            // Cada tela espera a leitura mais nova, sem deixar a anterior
            // desfazer a troca do ícone no cache global e no cofre.
            if (geracao !== geracaoDaLeitura)
              return categoriesFetchPromise ?? globalCategoriesCache ?? [];
            if (error) throw error;

            // Mesma régua do cofre: a ordem do banco pode diferir da do aparelho
            // (ordenação de acento e maiúscula), e a lista não pode pular de
            // lugar quando a origem muda.
            const adaptedCategories: Category[] = ordenarCategorias(
              (data || []).map((item) => ({
                id: item.id,
                name: item.nome,
                slug: item.slug || "",
                description: item.descricao || "",
                isActive: item.ativo ?? true,
                icone: item.icone ?? null,
                // Cache ou banco sem a coluna: cai no `icone` e na dedução pelo nome.
                iconeForma: item.icone_forma ?? null,
                createdAt: item.created_at,
              })),
            );
            globalCategoriesCache = adaptedCategories;
            lastCategoriesFetchTime = Date.now();
            // Resposta de verdade (lista vazia inclusive): a falha acabou.
            falhouSemNadaNaTela = false;
            tentativasAutomaticas = 0;
            cancelarNovaTentativa();
            atualizarErro(false);
            persistToVault(adaptedCategories);
            return adaptedCategories;
          } catch (error) {
            if (geracao !== geracaoDaLeitura)
              return categoriesFetchPromise ?? globalCategoriesCache ?? [];
            throw error;
          }
        })();

        categoriesFetchPromise = queryPromise;
        const data = await queryPromise;
        setCategories(data);
        // Só a releitura explícita (primeira carga, "Tentar de novo") entrega a
        // lista às outras telas montadas: as releituras silenciosas já são feitas
        // por cada tela, e entregar a delas por cima apagaria uma categoria
        // provisória que outra tela ainda está criando.
        if (!isSilent) {
          for (const instancia of instanciasMontadas) instancia.receber(data);
        }
      } catch (error) {
        console.error("Error fetching categories:", error);
        // Sem nada na tela, ainda há nova tentativa automática? Então o aviso
        // espera (um toast por tentativa seria barulho); quando as tentativas
        // acabam, ou quando já há lista na tela, o aviso sai como sempre.
        falhouSemNadaNaTela = globalCategoriesCache === null;
        const vaiTentarDeNovo = falhouSemNadaNaTela && agendarNovaTentativa();
        // A frase é o `id`: duas telas que aguardaram a MESMA consulta que falhou
        // mostram UM aviso.
        if (!vaiTentarDeNovo) {
          if (falhouSemNadaNaTela) atualizarErro(true);
          const frase = "Erro ao carregar categorias";
          toast.error(frase, { id: frase });
        }
      } finally {
        setIsLoading(false);
        if (geracao === geracaoDaLeitura) categoriesFetchPromise = null;
      }
    },
    [persistToVault],
  );

  // Entra na lista de telas que a nova tentativa automática atende (e sai ao
  // desmontar, soltando o relógio e os ouvidos de rede quando é a última).
  useEffect(() => {
    const instancia: InstanciaDoHook = {
      receber: (lista) => {
        setCategories(lista);
        setIsLoading(false);
      },
      definirErro: setErro,
      buscar: () => fetchCategories(true),
    };
    registrarInstancia(instancia);
    return () => removerInstancia(instancia);
  }, [fetchCategories]);

  useEffect(() => {
    if (globalCategoriesCache === null) {
      fetchCategories(false);
    } else if (categoriesFetchPromise) {
      fetchCategories(true, false);
    } else if (Date.now() - lastCategoriesFetchTime > FETCH_THROTTLE) {
      fetchCategories(true, true);
    }
  }, [fetchCategories]);

  // Outra tela renomeou, escondeu ou apagou uma categoria: relê já.
  useEffect(() => {
    const ouvinte = () => {
      void fetchCategories(true, true);
    };
    ouvintesDeMudanca.add(ouvinte);
    return () => {
      ouvintesDeMudanca.delete(ouvinte);
    };
  }, [fetchCategories]);

  const addCategory = useCallback(
    async (
      category: Omit<Category, "id" | "createdAt" | "slug">,
      silent?: boolean,
    ) => {
      // "Todas" e "all" são do filtro da vitrine e do painel: criar categoria com
      // esse nome a deixaria sem filtro. (Só a tela protege; o INSERT direto não.)
      const reservado = erroDoNomeReservado(category.name);
      if (reservado) {
        if (!silent) toast.error(reservado);
        throw new ErroDeCategoria(reservado);
      }
      // A mesma régua do renomear (o banco só a aplica lá): sem letra nem
      // número o endereço fica vazio e a segunda categoria assim colidiria com
      // a primeira, com a frase "já existe", que seria falsa.
      const invalido = erroDoNomeDaCategoria(category.name);
      if (invalido) {
        if (!silent) toast.error(invalido);
        throw new ErroDeCategoria(invalido, "22023");
      }
      const tempId = `temp-${Date.now()}`;
      const slug = slugDaCategoria(category.name);
      const newCategory: Category = {
        id: tempId,
        name: category.name,
        slug,
        description: category.description,
        isActive: category.isActive,
        createdAt: new Date().toISOString(),
      };

      setCategories((prev) => {
        const next = ordenarCategorias([...prev, newCategory]);
        persistToVault(next);
        return next;
      });

      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("categorias")
              .insert({
                nome: category.name,
                slug,
                descricao: category.description,
                ativo: category.isActive,
              })
              .select()
              .single(),
          ),
          PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS,
          () =>
            erroDeConsultaSemResposta(
              semRespostaDaCategoria("a categoria foi criada"),
            ),
        );

        if (error) throw error;

        const definitiva: Category = {
          id: data.id,
          name: data.nome,
          slug: data.slug || "",
          description: data.descricao || "",
          isActive: data.ativo ?? true,
          createdAt: data.created_at,
        };
        // A lista em memória do módulo é de onde nasce a PRÓXIMA tela (e ela
        // pula a rede dentro do minuto de espera): só a definitiva entra, a
        // provisória nunca saiu do estado desta tela. Sem lista carregada, nada
        // a atualizar: a primeira leitura traz tudo.
        if (globalCategoriesCache) {
          globalCategoriesCache = ordenarCategorias([
            ...globalCategoriesCache.filter((c) => c.id !== definitiva.id),
            definitiva,
          ]);
          descartarLeiturasEmVoo();
        }

        setCategories((prev) => {
          const final = prev.map((c) => (c.id === tempId ? definitiva : c));
          persistToVault(final);
          return final;
        });

        if (!silent) toast.success("Categoria criada com sucesso!");
        return data;
      } catch (error) {
        setCategories((prev) => {
          const reverted = prev.filter((c) => c.id !== tempId);
          persistToVault(reverted);
          return reverted;
        });
        console.error("Error adding category:", error);
        // Estourou o prazo: o servidor pode ter gravado. Não se afirma sucesso
        // nem falha; relê a lista real (a categoria passa a aparecer, e repetir
        // não cai em "já existe"). A releitura sobe a geração por conta própria.
        if (ehConsultaSemResposta(error)) avisarMudancaDeCategorias();
        // Nome único e endereço único no banco: o 23505 quer dizer "já existe
        // uma assim", e a lojista lê isso, não o erro cru.
        if ((error as { code?: unknown } | null)?.code === "23505") {
          if (!silent) toast.error(MENSAGEM_CATEGORIA_JA_EXISTE);
          throw new ErroDeCategoria(MENSAGEM_CATEGORIA_JA_EXISTE, "23505");
        }
        if (!silent)
          toast.error(
            ehConsultaSemResposta(error)
              ? (error as Error).message
              : (mensagemDeErroDeSessaoDoPainel(error) ??
                  "Erro ao criar categoria"),
          );
        throw error;
      }
    },
    [persistToVault],
  );

  // O NOME da categoria é a chave de produtos, banners e da regra de devolução
  // (texto, sem chave estrangeira). Trocar `categorias.nome` direto na tabela
  // deixava o produto órfão da vitrine, o banner apontando para página vazia e
  // a regra de "sem troca" apontando para um nome que não existe. Por isso
  // renomear e apagar passam SÓ pelas portas do banco (migration
  // 20261237000000), que trocam os quatro lugares numa transação e recusam o
  // que deixaria órfão. Nenhuma das duas mostra toast: quem chama decide o texto.
  const aplicarNaLista = useCallback(
    (trocar: (lista: Category[]) => Category[]) => {
      if (globalCategoriesCache) {
        globalCategoriesCache = ordenarCategorias(
          trocar(globalCategoriesCache),
        );
      }
      setCategories((prev) => {
        const next = ordenarCategorias(trocar(prev));
        persistToVault(next);
        return next;
      });
    },
    [persistToVault],
  );

  const renameCategory = useCallback(
    async (id: string, novoNome: string): Promise<ResultadoDoRenome> => {
      const reservado = erroDoNomeReservado(novoNome);
      if (reservado) throw new ErroDeCategoria(reservado, "22023");
      // A mesma régua (e a mesma frase) do criar: o banco também recusa, mas a
      // frase dele diz "sem letra" a quem escreveu só letras de outro alfabeto.
      const invalido = erroDoNomeDaCategoria(novoNome);
      if (invalido) throw new ErroDeCategoria(invalido, "22023");
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.rpc("renomear_categoria", {
            p_id: id,
            p_novo_nome: novoNome,
          }),
        ),
        PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS,
        () =>
          erroDeConsultaSemResposta(
            semRespostaDaCategoria("o nome foi trocado"),
          ),
      );
      if (error) {
        throw new ErroDeCategoria(
          mensagemDaFalhaDeCategoria(error),
          error.code,
        );
      }
      const resultado = lerResultadoDoRenome(data);
      aplicarNaLista((lista) =>
        lista.map((c) =>
          c.id === id
            ? { ...c, name: resultado.nome, slug: resultado.slug }
            : c,
        ),
      );
      avisarMudancaDeCategorias();
      if (resultado.mudou) {
        publicarMudancaDeCategoria({
          tipo: "renomeada",
          de: resultado.nomeAntigo,
          para: resultado.nome,
        });
      }
      return resultado;
    },
    [aplicarNaLista],
  );

  const deleteCategory = useCallback(
    async (id: string): Promise<ResultadoDoApagar> => {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.rpc("apagar_categoria_vazia", {
            p_id: id,
          }),
        ),
        PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS,
        () =>
          erroDeConsultaSemResposta(
            semRespostaDaCategoria("a categoria foi apagada"),
          ),
      );
      if (error) {
        throw new ErroDeCategoria(
          mensagemDaFalhaDeCategoria(error),
          error.code,
        );
      }
      const resultado = lerResultadoDoApagar(data);
      aplicarNaLista((lista) => lista.filter((c) => c.id !== id));
      avisarMudancaDeCategorias();
      publicarMudancaDeCategoria({ tipo: "apagada", nome: resultado.nome });
      return resultado;
    },
    [aplicarNaLista],
  );

  // Esconder da vitrine é a coluna `ativo`, que já existia e que a vitrine já
  // respeita: não mexe em nome nem em produto.
  const setCategoryActive = useCallback(
    async (id: string, ativa: boolean) => {
      // `.select("id")` porque o PostgREST responde sucesso mesmo quando a
      // política de acesso não deixa nenhuma linha passar (0 linhas, sem erro).
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from("categorias")
            .update({ ativo: ativa })
            .eq("id", id)
            .select("id"),
        ),
        PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS,
        () =>
          erroDeConsultaSemResposta(semRespostaDaCategoria("a vitrine mudou")),
      );
      if (error) {
        throw new ErroDeCategoria(
          mensagemDaFalhaDeCategoria(error),
          error.code,
        );
      }
      if (!data || data.length === 0) {
        throw new ErroDeCategoria(
          "Não foi possível mudar a categoria. Atualize a tela e tente de novo.",
        );
      }
      aplicarNaLista((lista) =>
        lista.map((c) => (c.id === id ? { ...c, isActive: ativa } : c)),
      );
      avisarMudancaDeCategorias();
      publicarMudancaDeCategoria({ tipo: "visibilidade" });
    },
    [aplicarNaLista],
  );

  const updateCategory = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Category, "id" | "createdAt" | "slug">>,
      silent = false,
    ) => {
      try {
        // O nome só muda pela porta do banco (veja acima); o slug é dela.
        if (updates.name !== undefined) await renameCategory(id, updates.name);
        if (updates.isActive !== undefined) {
          await setCategoryActive(id, updates.isActive);
        }
        if (updates.icone !== undefined || updates.iconeForma !== undefined) {
          if (!navigator.onLine) {
            throw new ErroDeCategoria(
              "Conecte-se à internet para mudar o ícone.",
            );
          }
          // As duas colunas vão no MESMO UPDATE: a escolha nunca fica pela metade
          // (a forma nova com a chave antiga, ou o contrário).
          const mudanca: {
            icone?: string | null;
            icone_forma?: string | null;
          } = {};
          const naLista: Partial<Category> = {};
          if (updates.icone !== undefined)
            mudanca.icone = naLista.icone = updates.icone;
          if (updates.iconeForma !== undefined)
            mudanca.icone_forma = naLista.iconeForma = updates.iconeForma;
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("categorias")
                .update(mudanca)
                .eq("id", id)
                .select("id"),
            ),
            PRAZO_DA_GRAVACAO_DA_CATEGORIA_MS,
            () =>
              erroDeConsultaSemResposta(
                semRespostaDaCategoria("o ícone mudou"),
              ),
          );
          if (error) throw error;
          if (!data?.length) {
            throw new ErroDeCategoria(
              "Não foi possível mudar o ícone. Atualize a tela e tente de novo.",
            );
          }
          aplicarNaLista((lista) =>
            lista.map((c) => (c.id === id ? { ...c, ...naLista } : c)),
          );
          avisarMudancaDeCategorias();
        }
        if (updates.description !== undefined) {
          const { error } = await supabase
            .from("categorias")
            .update({ descricao: updates.description })
            .eq("id", id);
          if (error) throw error;
          aplicarNaLista((lista) =>
            lista.map((c) =>
              c.id === id ? { ...c, description: updates.description } : c,
            ),
          );
        }
        if (!silent) toast.success("Categoria atualizada com sucesso!");
      } catch (error) {
        console.error("Error updating category:", error);
        if (!silent)
          toast.error(
            error instanceof ErroDeCategoria || ehConsultaSemResposta(error)
              ? (error as Error).message
              : (mensagemDeErroDeSessaoDoPainel(error) ??
                  "Erro ao atualizar categoria"),
          );
        throw error;
      }
    },
    [renameCategory, setCategoryActive, aplicarNaLista],
  );

  // Realtime sync: re-read from DataVault when RealtimeSyncEngine updates categories
  useSyncListener(
    ["categories"],
    useCallback(async () => {
      if (vaultRef.current) {
        // SEM guarda de "lista vazia": ela engolia o caso em que a lista
        // ficou vazia, e a tela seguia mostrando a categoria excluída até
        // alguém recarregar a página.
        //
        // Mas lista vazia tem DOIS significados: pode ser a lojista
        // excluindo a ÚLTIMA categoria em outro dispositivo (esvaziar é o
        // certo) OU uma leitura que falhou (conexão fechada por outra aba
        // durante um purge, store ausente...) -- o `catch` de `getAll`
        // resolve `[]` nos dois casos. Por isso `getAllOrThrow`, que
        // REJEITA em vez de mascarar a falha como "vazio de verdade".
        try {
          if (cofreFechado(vaultRef.current)) {
            vaultRef.current = await DataVault.init();
          }
          const fresh = ordenarCategorias(
            await vaultRef.current.getAllOrThrow<Category>("categories"),
          );
          // A lista do Realtime vale também para telas que montarem nos
          // próximos 60 s (janela do throttle) e para `categoriasEmMemoria()`.
          // Só atualiza quando o cache já existia: em cofre frio o Realtime
          // pode gravar um registro solto antes da primeira carga da rede.
          if (globalCategoriesCache !== null) {
            globalCategoriesCache = fresh;
            if (lastCategoriesFetchTime > 0) {
              lastCategoriesFetchTime = Date.now();
            }
          }
          setCategories(fresh);
        } catch (err) {
          // Leitura do cofre falhou -- manter o que já está na tela é
          // melhor que esvaziar a lista por causa de uma falha de leitura.
          console.warn(
            "[useCategories] Falha ao reler o cofre; mantendo a lista atual:",
            err,
          );
        }
      }
    }, []),
  );

  return {
    categories,
    isLoading,
    erro: erro && categories.length === 0,
    fetchCategories,
    addCategory,
    updateCategory,
    renameCategory,
    setCategoryActive,
    deleteCategory,
  };
}
