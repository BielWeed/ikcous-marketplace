import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import {
  PAGINA_DE_DESISTENCIAS,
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
const comPrazo = <T,>(resposta: PromiseLike<T>) =>
  aguardarComPrazo(
    Promise.resolve(resposta),
    15_000,
    () => new Error(ERRO_DE_LEITURA),
  );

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

  function atualizar() {
    setFalhaAoMarcar(false);
    setRodada((r) => r + 1);
  }

  async function marcar(id: string) {
    if (marcacaoEmCurso.current || carregando) return;
    marcacaoEmCurso.current = true;
    setMarcando(id);
    setFalhaAoMarcar(false);
    try {
      const { data, error } = await comPrazo(
        supabase.rpc("admin_desistencia_marcar", { p_id: id }),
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
          Desistências por contato — a conferir
        </h2>
        <button
          type="button"
          className={BOTAO}
          onClick={atualizar}
          disabled={carregando || !!marcando}
        >
          Atualizar desistências
        </button>
      </div>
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
              <p className="font-mono font-semibold">{item.protocolo}</p>
              <time
                dateTime={item.recebida_em}
                className="text-sm text-zinc-400"
              >
                {formatarDataHoraBrasilia(item.recebida_em)}
              </time>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-zinc-400">Número informado</dt>
                <dd>
                  {item.numero_digitado
                    ? `#${item.numero_digitado}`
                    : "Não informado"}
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
              <button
                type="button"
                className={BOTAO}
                disabled={carregando || !!marcando || falhaAoMarcar}
                onClick={() => void marcar(item.id)}
              >
                {marcando === item.id ? "Marcando…" : "Marcar como conferida"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!falha &&
        leitura &&
        (pagina > 0 || leitura.total > PAGINA_DE_DESISTENCIAS) && (
          <nav
            aria-label="Páginas de desistências"
            className="flex flex-wrap gap-2"
          >
            <button
              type="button"
              className={BOTAO}
              disabled={pagina === 0 || carregando || !!marcando}
              onClick={() => setPagina(pagina - 1)}
            >
              Anterior
            </button>
            <button
              type="button"
              className={BOTAO}
              disabled={
                (pagina + 1) * PAGINA_DE_DESISTENCIAS >= leitura.total ||
                carregando ||
                !!marcando
              }
              onClick={() => setPagina(pagina + 1)}
            >
              Próxima
            </button>
          </nav>
        )}
    </section>
  );
}
