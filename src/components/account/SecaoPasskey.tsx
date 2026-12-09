import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import {
  type PasskeyCadastrada,
  extrairListaDePasskeys,
  mensagemDoErroDePasskey,
  passkeyAuthDe,
} from "@/lib/passkey-login";
import { supabase } from "@/lib/supabase";
import { Fingerprint, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

function formatarDataDoAparelho(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return null;
  return dataNoFusoDaLoja(data);
}

export function SecaoPasskey() {
  const { user, cadastrarPasskey } = useAuth();
  const [aparelhos, setAparelhos] = useState<PasskeyCadastrada[]>([]);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [cadastrando, setCadastrando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [confirmandoId, setConfirmandoId] = useState<string | null>(null);
  const [removendoId, setRemovendoId] = useState<string | null>(null);

  const montadoRef = useRef(true);
  const contaAtualIdRef = useRef<string | null>(user?.id ?? null);
  const cadastrandoRef = useRef(false);
  const removendoRef = useRef(false);

  useEffect(() => {
    montadoRef.current = true;
    contaAtualIdRef.current = user?.id ?? null;
    return () => {
      montadoRef.current = false;
    };
  }, [user?.id]);

  const carregarAparelhos = useCallback(async () => {
    const contaId = contaAtualIdRef.current;
    if (!contaId) return;
    setCarregandoLista(true);
    setErroLista(null);
    try {
      const gestor = passkeyAuthDe(supabase.auth).passkey;
      if (typeof gestor?.list !== "function") {
        if (montadoRef.current && contaAtualIdRef.current === contaId) {
          setAparelhos([]);
        }
        return;
      }
      const { data, error } = await gestor.list();
      if (!montadoRef.current || contaAtualIdRef.current !== contaId) return;
      if (error) {
        setErroLista("Não foi possível carregar os aparelhos cadastrados.");
        return;
      }
      setAparelhos(extrairListaDePasskeys(data));
    } catch {
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setErroLista("Não foi possível carregar os aparelhos cadastrados.");
      }
    } finally {
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setCarregandoLista(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    void carregarAparelhos();
  }, [user?.id, carregarAparelhos]);

  if (!user) return null;

  const handleCadastrar = async () => {
    if (cadastrandoRef.current || !cadastrarPasskey) return;
    const contaId = user.id;
    cadastrandoRef.current = true;
    setCadastrando(true);
    setErroAcao(null);
    try {
      const resultado = await cadastrarPasskey();
      if (!montadoRef.current || contaAtualIdRef.current !== contaId) return;
      if (!resultado.ok) {
        setErroAcao(resultado.mensagem ?? mensagemDoErroDePasskey(null));
        return;
      }
      toast.success("Digital ou rosto cadastrado neste aparelho.");
      await carregarAparelhos();
    } catch (erro) {
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setErroAcao(mensagemDoErroDePasskey(erro));
      }
    } finally {
      cadastrandoRef.current = false;
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setCadastrando(false);
      }
    }
  };

  const handleRemover = async (id: string) => {
    if (removendoRef.current) return;
    const contaId = user.id;
    removendoRef.current = true;
    setRemovendoId(id);
    setErroAcao(null);
    try {
      // Assinatura vinda da doc oficial (supabase.com/docs/guides/auth/passkeys).
      const gestor = passkeyAuthDe(supabase.auth).passkey;
      if (typeof gestor?.delete !== "function") {
        setErroAcao(
          "Não foi possível remover este aparelho agora. Tente de novo.",
        );
        return;
      }
      // O SDK pede { passkeyId } (conferido em @supabase/auth-js 2.117.2) e o
      // método é chamado pelo objeto, nunca solto, para não perder o `this`.
      const { error } = await gestor.delete({ passkeyId: id });
      if (!montadoRef.current || contaAtualIdRef.current !== contaId) return;
      if (error) {
        setErroAcao(
          "Não foi possível remover este aparelho agora. Tente de novo.",
        );
        return;
      }
      setConfirmandoId(null);
      setAparelhos((atual) => atual.filter((item) => item.id !== id));
      toast.success("Aparelho removido.");
    } catch {
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setErroAcao(
          "Não foi possível remover este aparelho agora. Tente de novo.",
        );
      }
    } finally {
      removendoRef.current = false;
      if (montadoRef.current && contaAtualIdRef.current === contaId) {
        setRemovendoId(null);
      }
    }
  };

  return (
    <section
      aria-labelledby="seguranca-passkey-titulo"
      className="space-y-4 rounded-[14px] border border-border p-4"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Fingerprint
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground"
          />
          <h3
            id="seguranca-passkey-titulo"
            className="text-[15px] font-semibold text-foreground"
          >
            Digital ou rosto
          </h3>
        </div>
        <p className="text-[13px] leading-normal text-muted-foreground">
          Se a loja mudar de endereço, você precisará cadastrar de novo. Sua
          senha e o Google continuam funcionando.
        </p>
      </div>

      <Button
        type="button"
        variant="outline"
        disabled={cadastrando}
        onClick={() => void handleCadastrar()}
        className="h-[52px] min-h-11 w-full rounded-2xl border-[1.5px] border-solid border-foreground bg-background text-[15px] font-semibold text-foreground shadow-none hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring dark:border-foreground dark:bg-background dark:hover:bg-muted/40"
      >
        {cadastrando ? (
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <Fingerprint aria-hidden="true" className="size-4" />
        )}
        {cadastrando ? "Cadastrando…" : "Cadastrar neste aparelho"}
      </Button>

      {erroAcao && (
        <p
          role="alert"
          className="text-[13px] font-medium text-red-700 dark:text-red-400"
        >
          {erroAcao}
        </p>
      )}

      {carregandoLista ? (
        <p className="text-[13px] text-muted-foreground">
          Carregando aparelhos…
        </p>
      ) : erroLista ? (
        <div role="alert" className="space-y-2">
          <p className="text-[13px] text-muted-foreground">{erroLista}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void carregarAparelhos()}
            className="min-h-11 rounded-xl border-solid"
          >
            Tentar de novo
          </Button>
        </div>
      ) : aparelhos.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Nenhum aparelho cadastrado ainda.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {aparelhos.map((item) => {
            const nome = item.friendly_name?.trim() || "Aparelho";
            const data = formatarDataDoAparelho(item.created_at);
            const confirmando = confirmandoId === item.id;
            const removendo = removendoId === item.id;

            return (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {nome}
                  </p>
                  {data && (
                    <p className="text-xs text-muted-foreground">
                      Cadastrado em {data}
                    </p>
                  )}
                </div>

                {confirmando ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-foreground">
                      Remover este aparelho?
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={removendo}
                      onClick={() => setConfirmandoId(null)}
                      className="min-h-11 rounded-xl border-solid"
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={removendo}
                      onClick={() => void handleRemover(item.id)}
                      className="min-h-11 rounded-xl"
                    >
                      {removendo ? "Removendo…" : "Confirmar"}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={removendoId !== null}
                    onClick={() => {
                      setErroAcao(null);
                      setConfirmandoId(item.id);
                    }}
                    className="min-h-11 rounded-xl border-solid"
                  >
                    Remover
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
