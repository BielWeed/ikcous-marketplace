import { SecaoRecolhivel } from "@/components/admin/primitivos/SecaoRecolhivel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type IdentityUploadTarget,
  useStoreIdentityEditor,
} from "@/hooks/useStoreIdentityEditor";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import type { IdentityAsset, IdentityAssetRole } from "@/lib/storeIdentity";
import {
  APP_ICON_ROLES,
  type IdentityDraftFields,
  papeisSaoLogo,
} from "@/lib/storeIdentityDraft";
import type { View } from "@/types";
import type {
  EditorDeMinhaLoja,
  SituacaoDaMarca,
} from "@/views/admin/AdminAboutStoreView";
import { ChevronRight, Droplet } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";

export interface IdentitySettingsSectionProps {
  readonly onRegistrarSalvamento?: (editor: EditorDeMinhaLoja) => void;
  readonly active?: boolean;
  readonly onNavigate?: (view: View) => void;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onSituacaoChange?: (situacao: SituacaoDaMarca) => void;
}
// As cores moram em Cor do app (secundária/destaque só são preservadas).
// Cidade e UF NÃO são mais campos da marca: moram no Endereço da loja (Minha
// loja, painel simples §4), que as grava junto com o CEP. O rascunho da marca
// continua levando as duas no pacote de 8 chaves da `save_store_identity` (a
// RPC recusa pacote incompleto) e a tela de conflito continua comparando as
// duas — por isso `camposDoConflito` tem as seis, e `fields` só as que se
// editam aqui.
const camposEscondidos: readonly [keyof IdentityDraftFields, string, string][] =
  [
    ["storeCity", "Cidade", "store-city"],
    ["storeState", "Estado (UF)", "store-state"],
    ["primaryColor", "Cor do app", "store-color-hex"],
    ["secondaryColor", "Cor secundária", "store-secondary-color"],
    ["accentColor", "Cor de destaque", "store-accent-color"],
  ];
const fields: readonly [keyof IdentityDraftFields, string, string][] = [
  ["storeName", "Nome da loja", "store-name"],
];
const camposDoConflito: readonly [keyof IdentityDraftFields, string, string][] =
  [fields[0], ...camposEscondidos];
const previews: readonly [IdentityAssetRole, string, string][] = [
  ["header", "Cabeçalho", "PNG, JPEG, WebP estático ou SVG"],
  ["loader", "Abertura", "PNG, JPEG, WebP estático ou SVG"],
  ["icon_512", "Ícone do aplicativo", "PNG, 512 × 512"],
  ["og", "Compartilhamento", "PNG, 1200 × 630"],
];
// Nomes de gente (glossário do painel, "Ícones do app (avançado)"); os papéis
// (`favicon`, `apple_touch`…) são os da RPC e não mudam.
const advanced: readonly [IdentityAssetRole, string, string][] = [
  ["favicon", "Ícone da aba do navegador", "PNG, SVG ou ICO"],
  ["apple_touch", "Ícone do iPhone", "PNG, 180 × 180"],
  ["icon_192", "Ícone pequeno (192 × 192)", "PNG, 192 × 192"],
  ["icon_512", "Ícone grande (512 × 512)", "PNG, 512 × 512"],
  ["maskable_512", "Ícone do Android (recortado)", "PNG, 512 × 512"],
  ["og", "Arte de compartilhamento", "PNG, 1200 × 630"],
];
const ACCEPT_TODOS =
  "image/png,image/jpeg,image/webp,image/svg+xml,image/vnd.microsoft.icon,.ico";
const ACCEPT_LOGO = "image/png,image/jpeg,image/webp,image/svg+xml";
const ACCEPT_ICONE_ABA =
  "image/png,image/svg+xml,image/vnd.microsoft.icon,.ico";

function acceptDoAlvo(target: IdentityUploadTarget): string {
  if (target.kind === "app-icons") return "image/png";
  if (target.kind !== "asset") return ACCEPT_TODOS;
  if (papeisSaoLogo(target.roles)) return ACCEPT_LOGO;
  if (target.roles.includes("favicon")) return ACCEPT_ICONE_ABA;
  if (
    target.roles.includes("og") ||
    APP_ICON_ROLES.some((role) => target.roles.includes(role))
  ) {
    return "image/png";
  }
  return ACCEPT_TODOS;
}

function url(origin: string, asset: IdentityAsset) {
  return `${origin}/storage/v1/object/public/branding/${asset.path}`;
}

export function IdentitySettingsSection({
  active = true,
  onDirtyChange,
  onSituacaoChange,
  onNavigate,
  onRegistrarSalvamento,
}: IdentitySettingsSectionProps): React.JSX.Element {
  const editor = useStoreIdentityEditor(active);
  const [alsoOpening, setAlsoOpening] = useState(false);
  const [discardRequested, setDiscardRequested] = useState(false);
  const situacaoDaMarca: SituacaoDaMarca =
    editor.phase === "preparing" ||
    editor.phase === "uploading" ||
    editor.phase === "verifying"
      ? "enviando"
      : editor.phase === "checking" || editor.phase === "syncing"
        ? "conferindo"
        : editor.phase === "pending"
          ? "pendente"
          : editor.phase === "conflict"
            ? "conflito"
            : "pronta";
  useEffect(() => {
    if (!editor.dirty || !active || editor.phase !== "editing") {
      setDiscardRequested(false);
    }
  }, [editor.dirty, active, editor.phase]);
  useEffect(() => {
    onDirtyChange?.(editor.dirty);
  }, [editor.dirty, onDirtyChange]);
  useEffect(() => {
    onSituacaoChange?.(situacaoDaMarca);
  }, [situacaoDaMarca, onSituacaoChange]);
  useLayoutEffect(() => {
    onRegistrarSalvamento?.({
      alterado: editor.dirty,
      salvar: () => editor.save(),
    });
  });
  const { draft } = editor;
  if (!editor.allowed)
    return (
      <p role="alert" className="text-sm text-zinc-300">
        Entre com uma sessão de administrador para editar a identidade.
      </p>
    );
  if (!editor.origin)
    return (
      <p role="alert">
        Não foi possível identificar a loja. Confira a configuração do
        aplicativo.
      </p>
    );
  if (!draft)
    return (
      <div className="space-y-3 text-sm text-zinc-300" aria-live="polite">
        <p>{editor.message ?? "Carregando identidade da loja…"}</p>
        {editor.phase === "error" && (
          <Button
            type="button"
            className="min-h-11"
            disabled={!active}
            onClick={() => void editor.read()}
          >
            Tentar novamente
          </Button>
        )}
      </div>
    );

  const uploadControl = (
    label: string,
    target: IdentityUploadTarget,
    hint: string,
  ) => (
    <div className="space-y-1.5">
      <Label
        htmlFor={`identity-upload-${encodeURIComponent(label)}`}
        className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400"
      >
        {label}
      </Label>
      <Input
        id={`identity-upload-${encodeURIComponent(label)}`}
        className="h-11"
        type="file"
        accept={acceptDoAlvo(target)}
        disabled={
          editor.locked ||
          (target.kind === "source-add" && draft.assets.originals.length === 8)
        }
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void editor.upload(file, target);
        }}
      />
      <p className="text-xs text-zinc-400">
        {hint}.{" "}
        {target.kind === "asset" && papeisSaoLogo(target.roles)
          ? "Fotos até 50 MB, reduzidas para 1024 px; SVG até 20 MB."
          : "Até 20 MB, sem alterar o arquivo original."}
      </p>
    </div>
  );
  const hasConflict = editor.phase === "conflict";
  const waiting = editor.phase === "pending";
  return (
    <div data-minha-loja-identidade="" className="space-y-5 text-zinc-200">
      <p className="text-sm text-zinc-400">
        A cidade e a UF vêm do endereço da loja, no bloco abaixo. Confira o
        rascunho antes de salvar.
      </p>
      <fieldset
        data-minha-loja-nome=""
        disabled={editor.locked}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        <legend className="sr-only">Dados da identidade</legend>
        {fields.map(([key, label, id]) => {
          // Keys belong exclusively to the closed field list above.
          // eslint-disable-next-line security/detect-object-injection
          const value = draft.fields[key];
          return (
            <div key={key} className="space-y-1.5 xl:col-span-2">
              <Label
                htmlFor={id}
                className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400"
              >
                {label}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id={id}
                  className="h-11"
                  maxLength={160}
                  aria-invalid={!nomeTemConteudoVisivel(value)}
                  value={value}
                  onChange={(e) => editor.setField(key, e.target.value)}
                />
              </div>
            </div>
          );
        })}
      </fieldset>
      <button
        type="button"
        data-minha-loja-aparencia=""
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-solid border-admin-border px-3 text-left text-xs text-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold"
        disabled={!active}
        onClick={() => onNavigate?.("admin-app-color")}
      >
        <Droplet
          aria-hidden="true"
          className="size-4 shrink-0 text-admin-gold"
        />
        <span className="flex-1">A cor do app fica em Aparência do app</span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
      </button>
      <div
        data-minha-loja-logos=""
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        {previews.map(([role, label, hint]) => {
          // role comes from the closed preview list.
          // eslint-disable-next-line security/detect-object-injection
          const asset = draft.assets[role];
          return (
            <section
              key={role}
              aria-label={`Prévia: ${label}`}
              className="space-y-3 rounded-2xl border border-admin-border bg-zinc-950/40 p-4 shadow-xl"
            >
              <h3 className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-500">
                {label}
              </h3>
              <div
                data-minha-loja-logo=""
                className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-xl bg-admin-surface p-3"
              >
                <img
                  src={url(editor.origin, asset)}
                  alt={`${label} — ${draft.fields.storeName}`}
                  className="h-20 max-w-full object-contain"
                />
                <span className="max-w-full break-words text-sm">
                  {draft.fields.storeName}
                </span>
              </div>
              {role === "header" && (
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={alsoOpening}
                    disabled={editor.locked}
                    onChange={(e) => setAlsoOpening(e.target.checked)}
                    className="size-5 accent-foreground"
                  />
                  Usar também na abertura
                </label>
              )}
              {uploadControl(
                `Trocar ${label.toLowerCase()}`,
                role === "icon_512"
                  ? { kind: "app-icons" }
                  : {
                      kind: "asset",
                      roles:
                        role === "header" && alsoOpening
                          ? ["header", "loader"]
                          : [role],
                    },
                role === "icon_512"
                  ? `${hint}. Atualiza também o ícone do iPhone, o pequeno e o do Android, preservando as escolhas individuais deste rascunho`
                  : hint,
              )}
              {role === "icon_512" && (
                <p className="text-xs text-zinc-400">
                  No Android, o ícone mostra a logo da loja sobre a cor do app.
                </p>
              )}
            </section>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500">
        Estas prévias mostram as escolhas da identidade; o aplicativo instalado
        pode apresentá-las em outros tamanhos.
      </p>
      {/* Recolhida, mas montada: fechar só aplica `hidden` (SecaoRecolhivel),
          então upload em curso e escolhas do rascunho não se perdem. */}
      <div className="rounded-2xl border border-admin-border bg-zinc-950/40 px-4 pb-4 shadow-xl">
        <SecaoRecolhivel titulo="Ícones do app (avançado)">
          <div className="space-y-5">
            {advanced.map(([role, label, hint]) => (
              <div key={role}>
                {uploadControl(
                  `Trocar ${label}`,
                  { kind: "asset", roles: [role] },
                  hint,
                )}
              </div>
            ))}
            <section
              aria-label="Fontes guardadas"
              className="space-y-3 border-t border-admin-border pt-4"
            >
              <h3 className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-500">
                Fontes guardadas ({draft.assets.originals.length}/8)
              </h3>
              <p className="text-xs text-zinc-400">
                Retirar uma referência mantém o arquivo guardado, mas ele sai
                desta lista. Mantenha ao menos uma fonte.
              </p>
              {draft.assets.originals.map((asset, index) => (
                <div
                  key={`${asset.path}-${index}`}
                  className="space-y-2 rounded-xl border border-admin-border bg-zinc-900/40 p-3"
                >
                  <a
                    href={url(editor.origin, asset)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 text-sm underline transition-colors hover:text-admin-gold"
                  >
                    <img
                      src={url(editor.origin, asset)}
                      alt=""
                      className="size-12 object-contain"
                    />
                    Abrir fonte {index + 1}
                  </a>
                  {uploadControl(
                    `Substituir fonte ${index + 1}`,
                    { kind: "source-replace", index },
                    "PNG, JPEG, WebP, SVG ou ICO",
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 border-solid"
                    disabled={
                      editor.locked || draft.assets.originals.length === 1
                    }
                    onClick={() => editor.removeSource(index)}
                  >
                    Retirar referência {index + 1}
                  </Button>
                </div>
              ))}
              {draft.assets.originals.length === 8 && (
                <p className="text-sm text-amber-300">
                  Limite de oito fontes. Substitua ou retire uma referência para
                  guardar outra.
                </p>
              )}
              {uploadControl(
                "Adicionar fonte",
                { kind: "source-add" },
                "PNG, JPEG, WebP, SVG ou ICO",
              )}
              <p className="text-xs text-zinc-400">
                Guardar também como fonte, usando uma imagem já conferida:
              </p>
              <div className="flex flex-wrap gap-2">
                {previews.map(([role, label]) => {
                  // role is selected only from our closed preview list.
                  // eslint-disable-next-line security/detect-object-injection
                  const asset = draft.assets[role];
                  return (
                    <Button
                      key={role}
                      type="button"
                      variant="outline"
                      className="min-h-11 border-solid"
                      disabled={
                        editor.locked ||
                        draft.assets.originals.length === 8 ||
                        draft.assets.originals.some(
                          (source) => source.path === asset.path,
                        )
                      }
                      onClick={() =>
                        editor.keepSource({
                          asset,
                          url: url(editor.origin, asset),
                        })
                      }
                    >
                      Guardar {label.toLowerCase()} como fonte
                    </Button>
                  );
                })}
              </div>
            </section>
          </div>
        </SecaoRecolhivel>
      </div>
      {["preparing", "uploading", "verifying"].includes(editor.phase) && (
        <div role="status" className="space-y-2 text-sm">
          <p>
            {editor.phase === "preparing"
              ? "Preparando imagem"
              : editor.phase === "verifying"
                ? "Conferindo imagem"
                : "Enviando imagem"}
          </p>
          {editor.phase === "uploading" && editor.progress && (
            <p>
              {editor.progress.uploadedBytes.toLocaleString("pt-BR")} de{" "}
              {editor.progress.totalBytes.toLocaleString("pt-BR")} bytes
              confirmados
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 border-solid"
            onClick={editor.cancelUpload}
          >
            Cancelar envio
          </Button>
        </div>
      )}
      {editor.message && (
        <p role="status" aria-live="polite" className="text-sm leading-relaxed">
          {editor.message}
        </p>
      )}
      {(waiting || hasConflict) && (
        <div
          data-identidade-recuperacao=""
          role="alert"
          tabIndex={-1}
          className="space-y-3 rounded-2xl border border-amber-400/30 bg-amber-400/5 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-gold"
        >
          <Button
            type="button"
            data-identidade-recuperacao-acao={
              waiting || !editor.current ? "" : undefined
            }
            className="min-h-11"
            disabled={!active || editor.busy}
            onClick={() => void editor.read()}
          >
            {waiting ? "Conferir novamente" : "Conferir configuração atual"}
          </Button>
          {hasConflict && editor.current && (
            <>
              <p className="text-sm">Sua escolha / configuração atual:</p>
              <ul className="space-y-1 text-sm">
                {camposDoConflito.map(([key, label]) => {
                  // A Marca não edita a primária; uma semente apresentada sobre
                  // null não é alteração feita aqui. A tela Cor do app a compara.
                  if (key === "primaryColor") return null;
                  const rawKey = new Map<keyof IdentityDraftFields, string>([
                    ["storeName", "store_name"],
                    ["storeCity", "store_city"],
                    ["storeState", "store_state"],
                    ["primaryColor", "primary_color"],
                    ["secondaryColor", "secondary_color"],
                    ["accentColor", "accent_color"],
                  ]).get(key)!;
                  const current = Object.entries(editor.current!.identity).find(
                    ([name]) => name === rawKey,
                  )?.[1];
                  // key comes exclusively from the closed local field list.
                  // eslint-disable-next-line security/detect-object-injection
                  const mine = draft.fields[key];
                  const atual = typeof current === "string" ? current : "";
                  const diferente = key.endsWith("Color")
                    ? mine.toLowerCase() !== atual.toLowerCase()
                    : mine !== atual;
                  return diferente ? (
                    <li key={key}>
                      {label}: {mine || "Não informado"} /{" "}
                      {typeof current === "string" && current
                        ? current
                        : "Não informado"}
                    </li>
                  ) : null;
                })}
                {JSON.stringify(draft.assets) !==
                  JSON.stringify(editor.current.identity.branding_assets) && (
                  <li>
                    Imagens: há escolhas diferentes na configuração atual.
                  </li>
                )}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  data-identidade-recuperacao-acao=""
                  className="min-h-11"
                  disabled={!active}
                  onClick={() => editor.resolveConflict(true)}
                >
                  Revisar meu rascunho
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 border-solid"
                  disabled={!active}
                  onClick={() => editor.resolveConflict(false)}
                >
                  Usar configuração atual
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!onRegistrarSalvamento && (
          <Button
            type="button"
            className="min-h-11"
            disabled={editor.locked || !editor.dirty}
            onClick={() => void editor.save()}
          >
            {editor.phase === "saving"
              ? "Salvando identidade…"
              : "Salvar identidade"}
          </Button>
        )}
        {editor.phase === "editing" && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 border-solid"
            disabled={editor.locked || !editor.dirty}
            onClick={() => setDiscardRequested(true)}
          >
            Descartar alterações
          </Button>
        )}
      </div>
      {discardRequested &&
        editor.phase === "editing" &&
        editor.dirty &&
        active && (
          <div
            role="group"
            aria-label="Descartar rascunho de identidade"
            className="space-y-3 rounded-2xl border border-amber-400/30 bg-amber-400/5 p-4"
          >
            <p>
              Descartar as alterações deste rascunho? Os arquivos enviados
              permanecem guardados.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                className="min-h-11"
                disabled={editor.locked}
                onClick={() => {
                  editor.discard();
                  setDiscardRequested(false);
                }}
              >
                Sim, descartar rascunho
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 border-solid"
                onClick={() => setDiscardRequested(false)}
              >
                Continuar editando
              </Button>
            </div>
          </div>
        )}
    </div>
  );
}
