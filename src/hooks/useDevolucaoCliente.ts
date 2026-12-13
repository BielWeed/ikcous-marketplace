import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { NotificationContext } from "@/contexts/NotificationContextCore";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  STATUS_ABERTOS,
  TAMANHO_MAXIMO_DA_FOTO,
  TIPOS_DE_FOTO,
  caminhoDaFoto,
  foiDesfeitaPelaLoja,
  lerDevolucaoDetalhe,
  lerDevolucoesDoPedido,
  lerElegibilidade,
  lerResultadoDeStatus,
  lerResultadoSolicitacao,
  marcarDesfeitasPelaLoja,
  mensagemDoErro,
} from "@/lib/devolucao";
import { hojeEmSaoPaulo } from "@/lib/financeiro";
import { arquivoJpegSemExif } from "@/lib/jpeg-sem-exif";
import { converterHeicParaJpeg, ehHeic } from "@/lib/recusa-de-foto";
import { redimensionarImagem } from "@/lib/redimensiona-imagem";
import { supabase } from "@/lib/supabase";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import type {
  DevolucaoDetalhe,
  ElegibilidadeDevolucao,
  MetodoDevolucao,
  MotivoDevolucao,
  ResolucaoDevolucao,
  ResultadoSolicitacao,
  ResumoDevolucao,
  StatusDevolucao,
} from "@/types/devolucao";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";

export type Desfecho<T = undefined> =
  | { ok: true; valor: T }
  | { ok: false; erro: string };

export interface DadosDaSolicitacao {
  itens: Array<{ order_item_id: string; quantidade: number }>;
  motivo: MotivoDevolucao;
  detalhe: string;
  resolucao: ResolucaoDevolucao;
  metodo: MetodoDevolucao;
  fotos: string[];
}

export interface DevolucaoDoCliente {
  elegibilidade: ElegibilidadeDevolucao | null;
  /** Dados anteriores mantêm a folha montada, mas não autorizam o envio. */
  elegibilidadeDesatualizada: "conferindo" | "falha" | null;
  /** `devolucoes_do_pedido` — mais recente primeiro. */
  devolucoes: ResumoDevolucao[];
  /**
   * A ficha completa da devolução principal (instruções, trilha): a mais
   * recente que a loja não desfez; só há desfeitas, a mais recente delas.
   */
  atual: DevolucaoDetalhe | null;
  carregando: boolean;
  /** A última leitura falhou (rede, RPC ou forma inesperada). */
  erro: boolean;
  /**
   * Há aviso novo e não lido DESTE pedido que a leitura ainda não cobriu: quem
   * marca avisos como lidos espera, para a pista não sumir antes da tela mudar.
   */
  aguardandoAviso: boolean;
  recarregar: () => Promise<void>;
  solicitar: (
    dados: DadosDaSolicitacao,
  ) => Promise<Desfecho<ResultadoSolicitacao>>;
  enviarFoto: (arquivo: File, userId: string) => Promise<Desfecho<string>>;
  /** Apaga fotos enviadas e não usadas (melhor esforço; nunca lança). */
  descartarFotos: (caminhos: readonly string[]) => Promise<void>;
  cancelar: (id: string) => Promise<Desfecho>;
  informarEnvio: (id: string, codigo: string) => Promise<Desfecho>;
}

const ERRO_GENERICO = "Não foi possível concluir agora. Tente de novo.";
const PRAZO_DA_LEITURA_MS = 12_000;
const PRAZO_DA_GRAVACAO_MS = 20_000;
const PRAZO_DO_UPLOAD_DA_FOTO_MS = 90_000;
const SEM_RESPOSTA =
  "Sem resposta da rede. Confira se a mudança apareceu no pedido antes de tentar de novo.";
// A conexão caiu no meio (Chrome "Failed to fetch", Safari "Load failed",
// Firefox "NetworkError"): o `error` que o Supabase devolve no lugar de lançar,
// ou o próprio erro lançado. Mesma expressão de `mensagemDoErro`.
const RE_FALHA_DE_REDE =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;
const STATUS_EM_ANDAMENTO: readonly StatusDevolucao[] = STATUS_ABERTOS;

function ehFalhaDeRede(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const mensagem = (erro as { message?: unknown }).message;
  return typeof mensagem === "string" && RE_FALHA_DE_REDE.test(mensagem);
}

/**
 * Devolução/troca na tela do pedido do CLIENTE (plano 2026-09-26, seção
 * "Devoluções"). Lê a elegibilidade (o servidor decide prazos, métodos e o
 * que ainda pode voltar) e as devoluções do pedido; expõe as quatro ações
 * do cliente. Toda regra de negócio é do servidor — a tela só não oferece o
 * que a RPC recusaria, e mostra a recusa dela como veio quando acontece.
 *
 * `habilitado`: quem chama decide SE lê (pedido entregue + cliente logado —
 * convidado não tem `auth.uid()` e as RPCs recusam). O hook é chamado sempre
 * (regra do React) e, desligado, não busca nada.
 *
 * Sem realtime próprio: a mudança de status já chega ao cliente como aviso em
 * `notificacoes` (gatilho da migration); a tela relê ao abrir, após cada
 * ação dela (inclusive quando o servidor a recusa: a recusa quase sempre
 * quer dizer que o cartão na tela está velho), ao voltar ao app (aba
 * visível de novo ou conexão de volta) e quando chega aviso novo não lido
 * deste pedido no sino (tela deixada aberta enquanto a loja aprova).
 */
export function useDevolucaoCliente(
  orderId: string,
  habilitado: boolean,
): DevolucaoDoCliente {
  const dia = useDiaDeSaoPaulo(habilitado);
  const diaConferido = useRef(dia);
  const [elegibilidade, setElegibilidade] = useState<{
    dia: string;
    dados: ElegibilidadeDevolucao;
  } | null>(null);
  const [leituraDaElegibilidade, setLeituraDaElegibilidade] =
    useState<DevolucaoDoCliente["elegibilidadeDesatualizada"]>(null);
  const [devolucoes, setDevolucoes] = useState<ResumoDevolucao[]>([]);
  const [atual, setAtual] = useState<DevolucaoDetalhe | null>(null);
  // Pedido a que os dados acima pertencem: no primeiro render depois da troca
  // de `orderId` o estado ainda é do pedido anterior (a limpeza roda num efeito).
  const [idDosDados, setIdDosDados] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState(false);
  const [idDoErro, setIdDoErro] = useState<string | null>(null);
  const ativoRef = useRef(true);
  const orderIdRef = useRef(orderId);
  // Rodada da leitura: a resposta velha que chega depois da nova não pinta
  // a tela (mesmo padrão de useAvisosDoLojista).
  const rodadaRef = useRef(0);
  // Avisos não lidos deste pedido (sino) que uma leitura já cobriu (`vistos`,
  // estado: destrava a marcação) ou já começou (`iniciados`, ref: não relê duas
  // vezes pelo mesmo aviso). `pendentesRef` é o espelho de agora para o `carregar`.
  const [vistos, setVistos] = useState<ReadonlySet<string>>(new Set());
  const iniciadosRef = useRef<ReadonlySet<string>>(new Set());
  const pendentesRef = useRef<readonly string[]>([]);
  const notificacoes = useContext(NotificationContext)?.notifications;
  const chaveDosPendentes = (notificacoes ?? [])
    .filter((n) => !n.read && n.order_id === orderId)
    .map((n) => n.id)
    .join("|");
  // A RPC não tem chave de idempotência. O banco recusa duas devoluções
  // ativas; após resposta perdida, até uma nova já encerrada impede reenviar.
  const solicitacaoIncertaRef = useRef<{
    orderId: string;
    idsAnteriores: Set<string>;
  } | null>(null);

  const carregar = useCallback(async () => {
    if (!habilitado || !ativoRef.current || orderIdRef.current !== orderId) {
      return;
    }
    const rodada = ++rodadaRef.current;
    const valeAinda = () => ativoRef.current && rodada === rodadaRef.current;
    const cobertos = new Set(pendentesRef.current);
    iniciadosRef.current = new Set([...iniciadosRef.current, ...cobertos]);
    setCarregando(true);
    const diaDaConsulta = hojeEmSaoPaulo();
    setLeituraDaElegibilidade("conferindo");

    // A elegibilidade não depende da lista. Aplica assim que chega, mesmo se
    // a lista falhar ou ainda estiver esperando o detalhe.
    const lerElegibilidadeDoPedido = async () => {
      try {
        const resposta = await comPrazo(
          Promise.resolve(
            supabase.rpc("devolucao_elegibilidade", { p_order_id: orderId }),
          ),
          PRAZO_DA_LEITURA_MS,
        );
        const lida = resposta.error ? null : lerElegibilidade(resposta.data);
        if (!lida) throw new Error();
        if (valeAinda()) {
          setElegibilidade({ dia: diaDaConsulta, dados: lida });
          setLeituraDaElegibilidade(null);
          setIdDosDados(orderId);
        }
        return true;
      } catch {
        if (valeAinda()) setLeituraDaElegibilidade("falha");
        return false;
      }
    };

    const lerListaEDetalhe = async () => {
      try {
        return await comPrazo(
          (async () => {
            const resposta = await supabase.rpc("devolucoes_do_pedido", {
              p_order_id: orderId,
            });
            const lista = resposta.error
              ? null
              : lerDevolucoesDoPedido(resposta.data);
            if (!lista) throw new Error();

            if (lista.length === 0) return { lista, detalhe: null };

            const lerFicha = async (id: string) => {
              const resposta = await supabase.rpc("devolucao_detalhe", {
                p_id: id,
              });
              const ficha = resposta.error
                ? null
                : lerDevolucaoDetalhe(resposta.data);
              if (!ficha) throw new Error();
              return ficha;
            };
            const maisRecente = await lerFicha(lista[0].id);
            const anteriores = await marcarDesfeitasPelaLoja(
              lista.slice(1),
              (ids) =>
                supabase.rpc("devolucoes_desfeitas_pela_loja", { p_ids: ids }),
            );
            if (!foiDesfeitaPelaLoja(maisRecente)) {
              return {
                lista: [lista[0], ...anteriores],
                detalhe: maisRecente,
              };
            }

            // "Registrei errado" no topo da lista: a devolução do pedido é a
            // mais recente que a loja NÃO desfez. A ficha confere de novo pelo
            // ator do evento, que vale mesmo quando a marca não respondeu.
            let detalhe = maisRecente;
            const desfeitas = new Set([lista[0].id]);
            for (const linha of anteriores) {
              if (linha.desfeita_pela_loja) continue;
              const ficha = await lerFicha(linha.id);
              if (!foiDesfeitaPelaLoja(ficha)) {
                detalhe = ficha;
                break;
              }
              desfeitas.add(linha.id);
            }
            return {
              lista: [lista[0], ...anteriores].map((l) =>
                desfeitas.has(l.id) ? { ...l, desfeita_pela_loja: true } : l,
              ),
              detalhe,
            };
          })(),
          PRAZO_DA_LEITURA_MS,
        );
      } catch {
        return null;
      }
    };

    const [leuElegibilidade, historico] = await Promise.all([
      lerElegibilidadeDoPedido(),
      lerListaEDetalhe(),
    ]);
    if (!valeAinda()) return;
    if (historico) {
      const { lista, detalhe } = historico;
      const incerta = solicitacaoIncertaRef.current;
      if (
        incerta?.orderId === orderId &&
        lista.some((d) => !incerta.idsAnteriores.has(d.id))
      ) {
        // O pedido apareceu: não mantém a dúvida depois de ele ser encerrado.
        solicitacaoIncertaRef.current = null;
      }
      setDevolucoes(lista);
      setAtual(detalhe);
      setIdDosDados(orderId);
    }
    const falhou = !leuElegibilidade || !historico;
    if (falhou) setIdDoErro(orderId);
    setErro(falhou);
    setCarregando(false);
    // Falha também destrava: sem laço, e a tela já mostra o aviso de erro.
    setVistos((antes) => new Set([...antes, ...cobertos]));
  }, [orderId, habilitado]);

  // Antes dos efeitos de leitura: eles leem o espelho no mesmo ciclo.
  useEffect(() => {
    pendentesRef.current = chaveDosPendentes
      ? chaveDosPendentes.split("|")
      : [];
  }, [chaveDosPendentes]);

  useEffect(() => {
    ativoRef.current = true;
    orderIdRef.current = orderId;
    // Outro pedido começa sem dados nem erro da leitura anterior.
    setAtual(null);
    setElegibilidade(null);
    setLeituraDaElegibilidade(null);
    setDevolucoes([]);
    setIdDosDados(null);
    setIdDoErro(null);
    setErro(false);
    setCarregando(false);
    if (habilitado) void carregar();
    return () => {
      ativoRef.current = false;
      rodadaRef.current += 1;
    };
  }, [orderId, habilitado, carregar]);

  // Relê sem limpar os dados atuais: a folha pode ter um rascunho aberto.
  useEffect(() => {
    if (diaConferido.current === dia) return;
    diaConferido.current = dia;
    if (habilitado) void carregar();
  }, [dia, habilitado, carregar]);

  // Aviso novo deste pedido que nenhuma leitura cobriu: a loja mexeu na
  // devolução com a tela aberta. Na abertura o efeito de cima já cobriu.
  useEffect(() => {
    if (!habilitado) return;
    if (pendentesRef.current.some((id) => !iniciadosRef.current.has(id))) {
      void carregar();
    }
  }, [habilitado, chaveDosPendentes, carregar]);

  // Ficha aberta por muito tempo: a loja pode ter aprovado, recebido ou
  // cancelado sem a tela saber. Ao voltar ao app, relê (a guarda de rodada de
  // `carregar` descarta a resposta velha; os dados na tela ficam até a nova).
  useEffect(() => {
    if (!habilitado) return;
    const aoVoltarAba = () => {
      if (document.visibilityState === "visible") void carregar();
    };
    const aoVoltarConexao = () => void carregar();
    document.addEventListener("visibilitychange", aoVoltarAba);
    window.addEventListener("online", aoVoltarConexao);
    return () => {
      document.removeEventListener("visibilitychange", aoVoltarAba);
      window.removeEventListener("online", aoVoltarConexao);
    };
  }, [habilitado, carregar]);

  const solicitar = useCallback(
    async (
      dados: DadosDaSolicitacao,
    ): Promise<Desfecho<ResultadoSolicitacao>> => {
      const desmarcar = marcarOperacaoSensivel("solicitacao-de-devolucao");
      const idsAnteriores = new Set(devolucoes.map((d) => d.id));
      // A rede caiu no meio do envio: o servidor pode ter gravado e só a
      // resposta se perdeu. Mesmo tratamento do tempo esgotado (envio incerto),
      // com uma releitura na hora: a devolução nova e em andamento que
      // apareceu é este pedido, e a cliente vê o protocolo. Sem ela (ou sem
      // conseguir ler), a frase de incerteza, e a próxima tentativa confere o
      // pedido antes de reenviar — nunca "Já existe uma devolução em andamento".
      const conferirEnvioIncerto = async (): Promise<
        Desfecho<ResultadoSolicitacao>
      > => {
        try {
          const resposta = await comPrazo(
            Promise.resolve(
              supabase.rpc("devolucoes_do_pedido", { p_order_id: orderId }),
            ),
            PRAZO_DA_LEITURA_MS,
          );
          const lista = resposta.error
            ? null
            : lerDevolucoesDoPedido(resposta.data);
          const nova = lista?.find(
            (d) =>
              !idsAnteriores.has(d.id) &&
              STATUS_EM_ANDAMENTO.includes(d.status),
          );
          if (nova) {
            void carregar();
            return {
              ok: true,
              valor: {
                id: nova.id,
                protocolo: nova.protocolo,
                tipo: nova.tipo,
                status: nova.status,
              },
            };
          }
        } catch {
          // A releitura também não respondeu: continua incerto.
        }
        if (
          ativoRef.current &&
          orderIdRef.current === orderId &&
          solicitacaoIncertaRef.current?.orderId !== orderId
        ) {
          solicitacaoIncertaRef.current = { orderId, idsAnteriores };
        }
        void carregar();
        return { ok: false, erro: SEM_RESPOSTA };
      };
      try {
        const incerta = solicitacaoIncertaRef.current;
        if (incerta?.orderId === orderId) {
          const resposta = await comPrazo(
            Promise.resolve(
              supabase.rpc("devolucoes_do_pedido", { p_order_id: orderId }),
            ),
            PRAZO_DA_LEITURA_MS,
          );
          const lista = resposta.error
            ? null
            : lerDevolucoesDoPedido(resposta.data);
          if (
            lista?.some((d) => !incerta.idsAnteriores.has(d.id)) &&
            solicitacaoIncertaRef.current === incerta
          ) {
            solicitacaoIncertaRef.current = null;
          }
          if (
            !lista ||
            lista.some(
              (d) =>
                !incerta.idsAnteriores.has(d.id) ||
                ["solicitada", "aprovada", "em_transito", "recebida"].includes(
                  d.status,
                ),
            )
          ) {
            void carregar();
            return { ok: false, erro: SEM_RESPOSTA };
          }
          solicitacaoIncertaRef.current = null;
        }
        const { data, error } = await comPrazo(
          Promise.resolve(
            supabase.rpc("solicitar_devolucao", {
              p_order_id: orderId,
              p_itens: dados.itens,
              p_motivo: dados.motivo,
              p_detalhe: dados.detalhe.trim() || null,
              p_resolucao: dados.resolucao,
              p_metodo: dados.metodo,
              p_fotos: dados.fotos,
            }),
          ),
          PRAZO_DA_GRAVACAO_MS,
          undefined,
          () => {
            if (
              solicitacaoIncertaRef.current?.idsAnteriores === idsAnteriores
            ) {
              solicitacaoIncertaRef.current = null;
            }
            void carregar();
          },
        );
        if (error) {
          if (ehFalhaDeRede(error)) return await conferirEnvioIncerto();
          await carregar();
          return { ok: false, erro: mensagemDoErro(error, ERRO_GENERICO) };
        }
        const resultado = lerResultadoSolicitacao(data);
        if (!resultado) {
          await carregar();
          return {
            ok: false,
            erro: "Não conseguimos confirmar o pedido. Confira se ele apareceu no pedido antes de tentar de novo.",
          };
        }
        // Pedido registrado: o protocolo já está na mão. A releitura segue em
        // segundo plano (`carregar` nunca rejeita e tem prazo próprio); esperar
        // por ela deixava a cliente até 12 s olhando "Registrando o pedido…"
        // com a rede lenta. Se ela falhar, só o aviso de leitura aparece.
        void carregar();
        return { ok: true, valor: resultado };
      } catch (e) {
        if (e instanceof PrazoEsgotado) {
          if (
            ativoRef.current &&
            orderIdRef.current === orderId &&
            solicitacaoIncertaRef.current?.orderId !== orderId
          ) {
            solicitacaoIncertaRef.current = { orderId, idsAnteriores };
          }
          void carregar();
          return { ok: false, erro: SEM_RESPOSTA };
        }
        if (ehFalhaDeRede(e)) return await conferirEnvioIncerto();
        await carregar();
        return { ok: false, erro: mensagemDoErro(e, ERRO_GENERICO) };
      } finally {
        desmarcar();
      }
    },
    [orderId, carregar, devolucoes],
  );

  /**
   * Apaga do bucket as fotos que o cliente enviou e NÃO usou (tirou da lista,
   * ou fechou a tela sem concluir). "O melhor possível": a política de DELETE
   * do bucket (20261216) só deixa apagar foto da própria pasta que nenhuma
   * devolução referencia, e qualquer falha aqui é ignorada — a limpeza nunca
   * atrapalha o cliente.
   */
  const descartarFotos = useCallback(
    async (caminhos: readonly string[]): Promise<void> => {
      if (caminhos.length === 0) return;
      const desmarcar = marcarOperacaoSensivel(
        "descarte-de-fotos-de-devolucao",
      );
      try {
        await supabase.storage.from("devolucoes").remove([...caminhos]);
      } catch {
        // melhor esforço
      } finally {
        desmarcar();
      }
    },
    [],
  );

  const enviarFoto = useCallback(
    async (arquivo: File, userId: string): Promise<Desfecho<string>> => {
      const ehArquivoHeic = ehHeic(arquivo);
      if (!ehArquivoHeic && !TIPOS_DE_FOTO.includes(arquivo.type)) {
        return { ok: false, erro: "Envie fotos em JPG, PNG ou WEBP." };
      }
      const desmarcar = marcarOperacaoSensivel("foto-de-devolucao");
      try {
        let entrada = arquivo;
        if (ehArquivoHeic) {
          const convertida = await comPrazo(
            converterHeicParaJpeg(arquivo),
            PRAZO_DA_GRAVACAO_MS,
          );
          if (!ativoRef.current || orderIdRef.current !== orderId) {
            return { ok: false, erro: ERRO_GENERICO };
          }
          if (!convertida || !TIPOS_DE_FOTO.includes(convertida.type)) {
            return { ok: false, erro: "Envie fotos em JPG, PNG ou WEBP." };
          }
          entrada = convertida;
        }
        // Se o preparo da foto atrasar, não começa um upload após liberar a tela.
        // Abaixo de 400 KB o redimensionamento devolve o arquivo cru, com o
        // EXIF (GPS de onde o cliente mora): o JPEG sai limpo, como o de
        // produto e banner. PNG e WebP passam como vieram (mesmo tipo).
        const pronto = await comPrazo(
          redimensionarImagem(entrada).then(arquivoJpegSemExif),
          PRAZO_DA_GRAVACAO_MS,
        );
        if (!ativoRef.current || orderIdRef.current !== orderId) {
          return { ok: false, erro: ERRO_GENERICO };
        }
        if (!TIPOS_DE_FOTO.includes(pronto.type) || ehHeic(pronto)) {
          return { ok: false, erro: "Envie fotos em JPG, PNG ou WEBP." };
        }
        if (pronto.size > TAMANHO_MAXIMO_DA_FOTO) {
          return {
            ok: false,
            erro: "A foto passa de 5 MB. Escolha uma menor.",
          };
        }
        const caminho = caminhoDaFoto(
          userId,
          orderId,
          gerarUuidV4(),
          pronto.type,
        );
        const { error } = await comPrazo(
          supabase.storage.from("devolucoes").upload(caminho, pronto, {
            contentType: pronto.type,
            upsert: false,
          }),
          PRAZO_DO_UPLOAD_DA_FOTO_MS,
          undefined,
          (resposta) => {
            if (!resposta.error) void descartarFotos([caminho]);
          },
        );
        if (error) {
          return {
            ok: false,
            erro: mensagemDoErro(error, "Não foi possível enviar a foto."),
          };
        }
        if (!ativoRef.current || orderIdRef.current !== orderId) {
          void descartarFotos([caminho]);
          return { ok: false, erro: ERRO_GENERICO };
        }
        return { ok: true, valor: caminho };
      } catch (e) {
        return {
          ok: false,
          erro:
            e instanceof PrazoEsgotado
              ? "Sem resposta da rede. Confira a conexão antes de tentar enviar a foto de novo."
              : mensagemDoErro(e, "Não foi possível enviar a foto."),
        };
      } finally {
        desmarcar();
      }
    },
    [orderId, descartarFotos],
  );

  const cancelar = useCallback(
    async (id: string): Promise<Desfecho> => {
      const desmarcar = marcarOperacaoSensivel("cancelamento-de-devolucao");
      try {
        const { data, error } = await comPrazo(
          Promise.resolve(supabase.rpc("cancelar_devolucao", { p_id: id })),
          PRAZO_DA_GRAVACAO_MS,
          undefined,
          () => {
            void carregar();
          },
        );
        if (error) {
          if (ehFalhaDeRede(error)) {
            void carregar();
            return { ok: false, erro: SEM_RESPOSTA };
          }
          // O servidor recusou: o cartão na tela provavelmente está velho
          // (a loja já mudou o status). Relê para ele se corrigir sozinho.
          await carregar();
          return { ok: false, erro: mensagemDoErro(error, ERRO_GENERICO) };
        }
        await carregar();
        return lerResultadoDeStatus(data)
          ? { ok: true, valor: undefined }
          : { ok: false, erro: ERRO_GENERICO };
      } catch (e) {
        if (e instanceof PrazoEsgotado || ehFalhaDeRede(e)) {
          void carregar();
          return { ok: false, erro: SEM_RESPOSTA };
        }
        return { ok: false, erro: mensagemDoErro(e, ERRO_GENERICO) };
      } finally {
        desmarcar();
      }
    },
    [carregar],
  );

  const informarEnvio = useCallback(
    async (id: string, codigo: string): Promise<Desfecho> => {
      const desmarcar = marcarOperacaoSensivel("envio-de-devolucao");
      try {
        const { data, error } = await comPrazo(
          Promise.resolve(
            supabase.rpc("informar_envio_devolucao", {
              p_id: id,
              p_codigo_rastreio: codigo.trim(),
            }),
          ),
          PRAZO_DA_GRAVACAO_MS,
          undefined,
          () => {
            void carregar();
          },
        );
        if (error) {
          if (ehFalhaDeRede(error)) {
            void carregar();
            return { ok: false, erro: SEM_RESPOSTA };
          }
          // O servidor recusou: o cartão na tela provavelmente está velho
          // (a loja já mudou o status). Relê para ele se corrigir sozinho.
          await carregar();
          return { ok: false, erro: mensagemDoErro(error, ERRO_GENERICO) };
        }
        await carregar();
        return lerResultadoDeStatus(data)
          ? { ok: true, valor: undefined }
          : { ok: false, erro: ERRO_GENERICO };
      } catch (e) {
        if (e instanceof PrazoEsgotado || ehFalhaDeRede(e)) {
          void carregar();
          return { ok: false, erro: SEM_RESPOSTA };
        }
        return { ok: false, erro: mensagemDoErro(e, ERRO_GENERICO) };
      } finally {
        desmarcar();
      }
    },
    [carregar],
  );

  const dadosSaoDesteId = idDosDados === orderId;
  const aguardandoAviso =
    habilitado &&
    chaveDosPendentes !== "" &&
    chaveDosPendentes.split("|").some((id) => !vistos.has(id));
  return {
    aguardandoAviso,
    elegibilidade: dadosSaoDesteId ? (elegibilidade?.dados ?? null) : null,
    elegibilidadeDesatualizada:
      dadosSaoDesteId && elegibilidade
        ? (leituraDaElegibilidade ??
          (elegibilidade.dia !== dia ? "conferindo" : null))
        : null,
    devolucoes: dadosSaoDesteId ? devolucoes : [],
    atual: dadosSaoDesteId ? atual : null,
    carregando,
    erro: idDoErro === orderId && erro,
    recarregar: carregar,
    solicitar,
    enviarFoto,
    descartarFotos,
    cancelar,
    informarEnvio,
  };
}
