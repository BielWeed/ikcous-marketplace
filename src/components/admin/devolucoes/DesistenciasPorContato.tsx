import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import {
  type DesistenciaDoPainel,
  PAGINA_DE_DESISTENCIAS,
  consumirDesistenciasConferidas,
  espiarDesistenciasConferidas,
  lerDesistenciasConferidas,
  lerDesistenciasDoPainel,
} from "@/lib/desistencias-do-painel";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { aguardarComPrazo } from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { useEffect, useId, useRef, useState } from "react";

const BOTAO =
  "min-h-11 rounded-xl border border-solid border-admin-border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const ERRO_DE_LEITURA = "Não consegui carregar as desistências.";
const ERRO_DE_MARCACAO =
  "Não deu para confirmar a marcação. Atualize a lista antes de tentar de novo.";
const O_QUE_MARCAR_FAZ =
  "Use depois de falar com a cliente e resolver o caso dela. Marcar só anota que você conferiu. Não cancela o pedido, não devolve dinheiro e não avisa a cliente.";
const DEPOIS_COM_LISTA =
  "Ela sai desta lista e passa para “Conferidas”, onde protocolo, contato, motivo e data continuam visíveis.";
// Loja sem a função nova (ou sem saber se tem): não prometer que dá para rever.
const DEPOIS_SEM_LISTA =
  "Ela sai desta lista e talvez não dê para ver de novo por aqui. Antes de confirmar, anote o protocolo e o contato.";
const comPrazo = <T,>(resposta: PromiseLike<T>) =>
  aguardarComPrazo(
    Promise.resolve(resposta),
    15_000,
    () => new Error(ERRO_DE_LEITURA),
  );

function DadosDaDesistencia({ item }: { item: DesistenciaDoPainel }) {
  return (
    <>
      <p className="font-mono font-semibold">{item.protocolo}</p>
      <time dateTime={item.recebida_em} className="text-sm text-zinc-400">
        {formatarDataHoraBrasilia(item.recebida_em)}
      </time>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-zinc-400">Número informado</dt>
        <dd>
          {item.numero_digitado ? `#${item.numero_digitado}` : "Não informado"}
        </dd>
        <dt className="text-zinc-400">
          {item.contato_tipo === "email" ? "E-mail" : "WhatsApp"}
        </dt>
        <dd>{item.contato}</dd>
        <dt className="text-zinc-400">Motivo</dt>
        <dd className="whitespace-pre-wrap">
          {item.motivo ?? "Não informado"}
        </dd>
        <dt className="text-zinc-400">Compra</dt>
        <dd>
          {item.pedido_id
            ? `Pedido localizado: #${numeroDoPedido(item.pedido_id)}`
            : "Pedido não localizado"}
        </dd>
      </dl>
    </>
  );
}

function Paginas({
  pagina,
  total,
  ocupado,
  aoMudar,
}: {
  pagina: number;
  total: number;
  ocupado: boolean;
  aoMudar: (pagina: number) => void;
}) {
  if (pagina === 0 && total <= PAGINA_DE_DESISTENCIAS) return null;
  return (
    <nav aria-label="Páginas de desistências" className="flex flex-wrap gap-2">
      <button
        type="button"
        className={BOTAO}
        disabled={pagina === 0 || ocupado}
        onClick={() => aoMudar(pagina - 1)}
      >
        Anterior
      </button>
      <button
        type="button"
        className={BOTAO}
        disabled={(pagina + 1) * PAGINA_DE_DESISTENCIAS >= total || ocupado}
        onClick={() => aoMudar(pagina + 1)}
      >
        Próxima
      </button>
    </nav>
  );
}

/** As já conferidas, da conferência mais recente para a mais antiga. Só leitura. */
function ListaDeConferidas({ releitura }: { releitura: string }) {
  const [pagina, setPagina] = useState(0);
  const [leitura, setLeitura] = useState<Awaited<
    ReturnType<typeof lerDesistenciasConferidas>
  > | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falha, setFalha] = useState(false);

  useEffect(() => {
    let atual = true;
    setCarregando(true);
    setFalha(false);
    void comPrazo(lerDesistenciasConferidas(pagina)).then(
      (nova) => {
        if (!atual) return;
        if (nova && !nova.itens.length && pagina > 0) {
          setPagina(
            Math.max(0, Math.ceil(nova.total / PAGINA_DE_DESISTENCIAS) - 1),
          );
          return;
        }
        setLeitura(nova);
        setCarregando(false);
      },
      () => {
        if (!atual) return;
        setFalha(true);
        setCarregando(false);
      },
    );
    return () => {
      atual = false;
    };
  }, [pagina, releitura]);

  return (
    <>
      {carregando && (
        <p role="status" className="text-sm text-zinc-400">
          Carregando as conferidas…
        </p>
      )}
      {falha && (
        <p role="alert" className="text-sm text-amber-300">
          {ERRO_DE_LEITURA}
        </p>
      )}
      {!carregando && !falha && leitura === null && (
        <p className="text-sm text-zinc-400">
          Esta loja ainda não mostra as conferidas. Elas aparecem aqui depois da
          próxima atualização.
        </p>
      )}
      {!carregando && !falha && leitura?.total === 0 && (
        <p className="text-sm text-zinc-400">
          Nenhuma desistência conferida ainda.
        </p>
      )}
      {!falha && !!leitura?.itens.length && (
        <ul className="mt-2 divide-y divide-admin-border">
          {leitura.itens.map((item) => (
            <li
              key={item.id}
              className="space-y-2 py-3 [overflow-wrap:anywhere]"
            >
              <DadosDaDesistencia item={item} />
              <p className="text-sm text-zinc-400">
                Conferida em {formatarDataHoraBrasilia(item.conferida_em)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {!falha && leitura && (
        <Paginas
          pagina={pagina}
          total={leitura.total}
          ocupado={carregando}
          aoMudar={setPagina}
        />
      )}
    </>
  );
}

export function DesistenciasPorContato({
  inerte,
  releitura = 0,
}: {
  inerte: boolean;
  /** Sobe quando a lojista pede para atualizar a tela inteira. */
  releitura?: number;
}) {
  const idTitulo = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const marcacaoEmCurso = useRef(false);
  // A tela de Devoluções tem o próprio Voltar por baixo (a ficha aberta).
  const { confirmar, dialogo } = useConfirmarAcao({
    alvoDoFoco: titulo,
    antesDaGuarda: true,
  });
  const [vendoConferidas, setVendoConferidas] = useState(() =>
    espiarDesistenciasConferidas(),
  );
  useEffect(() => consumirDesistenciasConferidas(), []);
  // `null`: ainda não sei (lendo, ou a leitura caiu).
  const [temConferidas, setTemConferidas] = useState<boolean | null>(null);
  const [pagina, setPagina] = useState(0);
  const [rodada, setRodada] = useState(0);
  const [leitura, setLeitura] = useState<Awaited<
    ReturnType<typeof lerDesistenciasDoPainel>
  > | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falha, setFalha] = useState(false);
  const [marcando, setMarcando] = useState<string | null>(null);
  const [falhaAoMarcar, setFalhaAoMarcar] = useState(false);

  useEffect(() => {
    let atual = true;
    setCarregando(true);
    setFalha(false);
    void comPrazo(lerDesistenciasDoPainel(pagina)).then(
      (nova) => {
        if (!atual) return;
        if (!nova.itens.length && pagina > 0) {
          setPagina(
            Math.max(0, Math.ceil(nova.total / PAGINA_DE_DESISTENCIAS) - 1),
          );
          return;
        }
        setLeitura(nova);
        setCarregando(false);
      },
      () => {
        if (!atual) return;
        setFalha(true);
        setCarregando(false);
      },
    );
    return () => {
      atual = false;
    };
  }, [pagina, rodada, releitura]);

  // Só a contagem: diz se esta loja tem a lista de conferidas.
  useEffect(() => {
    let atual = true;
    void comPrazo(lerDesistenciasConferidas()).then(
      (lido) => {
        if (atual) setTemConferidas(lido !== null);
      },
      () => {
        // Sem resposta, fica como estava: a pergunta não promete o que não sabe.
      },
    );
    return () => {
      atual = false;
    };
  }, [rodada, releitura]);

  function atualizar() {
    setFalhaAoMarcar(false);
    setRodada((r) => r + 1);
  }

  async function marcar(item: DesistenciaDoPainel) {
    if (marcacaoEmCurso.current || carregando) return;
    marcacaoEmCurso.current = true;
    try {
      // Marcada, ela sai desta fila para sempre: um toque só não basta.
      const sim = await confirmar({
        titulo: `Marcar ${item.protocolo} como conferida?`,
        texto: `${O_QUE_MARCAR_FAZ}\n\n${temConferidas ? DEPOIS_COM_LISTA : DEPOIS_SEM_LISTA}`,
        verbo: "Sim, já conferi",
      });
      if (!sim) return;
      setMarcando(item.id);
      setFalhaAoMarcar(false);
      const { data, error } = await comPrazo(
        supabase.rpc("admin_desistencia_marcar", { p_id: item.id }),
      );
      if (error || data !== true) throw new Error(ERRO_DE_MARCACAO);
      titulo.current?.focus();
      atualizar();
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    } catch {
      setFalhaAoMarcar(true);
    } finally {
      marcacaoEmCurso.current = false;
      setMarcando(null);
    }
  }

  return (
    <section
      inert={inerte}
      aria-labelledby={idTitulo}
      className="rounded-2xl border border-admin-border bg-admin-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={idTitulo} tabIndex={-1} ref={titulo} className="font-semibold">
          {vendoConferidas
            ? "Desistências por contato — conferidas"
            : "Desistências por contato — a conferir"}
        </h2>
        <div className="flex flex-wrap gap-2">
          {(vendoConferidas || temConferidas !== false) && (
            <button
              type="button"
              className={BOTAO}
              onClick={() => setVendoConferidas((v) => !v)}
              disabled={!!marcando}
            >
              {vendoConferidas
                ? "Voltar às que faltam conferir"
                : "Ver conferidas"}
            </button>
          )}
          <button
            type="button"
            className={BOTAO}
            onClick={atualizar}
            disabled={carregando || !!marcando}
          >
            Atualizar desistências
          </button>
        </div>
      </div>
      {vendoConferidas ? (
        <ListaDeConferidas releitura={`${rodada}:${releitura}`} />
      ) : (
        <>
          {carregando && (
            <p role="status" className="text-sm text-zinc-400">
              Conferindo desistências…
            </p>
          )}
          {falha && (
            <p role="alert" className="text-sm text-amber-300">
              {ERRO_DE_LEITURA}
            </p>
          )}
          {falhaAoMarcar && (
            <p role="alert" className="text-sm text-amber-300">
              {ERRO_DE_MARCACAO}
            </p>
          )}
          {!carregando && !falha && leitura?.total === 0 && (
            <p className="text-sm text-zinc-400">
              Nenhuma desistência por contato a conferir.
            </p>
          )}
          {!falha && !!leitura?.itens.length && (
            <ul className="mt-2 divide-y divide-admin-border">
              {leitura.itens.map((item) => (
                <li
                  key={item.id}
                  className="space-y-2 py-3 [overflow-wrap:anywhere]"
                >
                  <DadosDaDesistencia item={item} />
                  <button
                    type="button"
                    className={BOTAO}
                    disabled={carregando || !!marcando || falhaAoMarcar}
                    onClick={() => void marcar(item)}
                  >
                    {marcando === item.id
                      ? "Marcando…"
                      : "Marcar como conferida"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!falha && leitura && (
            <Paginas
              pagina={pagina}
              total={leitura.total}
              ocupado={carregando || !!marcando}
              aoMudar={setPagina}
            />
          )}
        </>
      )}
      {dialogo}
    </section>
  );
}
