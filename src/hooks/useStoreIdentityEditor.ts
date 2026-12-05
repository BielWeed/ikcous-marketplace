import { validaCorDaLoja } from "@/config/cor-da-loja";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import {
  type IdentityAdminOptions,
  type StoreIdentityIntent,
  readAdminStoreIdentity,
  saveAdminStoreIdentity,
} from "@/lib/adminStoreIdentity";
import { lerChaveSupabase, lerSupabaseUrl } from "@/lib/env-valores";
import type { VerifiedPublicIdentityAsset } from "@/lib/publicStoreIdentity";
import {
  type IdentityAssetRole,
  normalizeSupabaseOrigin,
} from "@/lib/storeIdentity";
import {
  APP_ICON_ROLES,
  type AppIconRole,
  type IdentityDraftChange,
  IdentityDraftError,
  type IdentityDraftFields,
  type IdentityEditorDraft,
  buildIdentityEditorIntent,
  changeIdentityEditorDraft,
  createIdentityEditorDraft,
  identityEditorDraftIsDirty,
  papeisSaoLogo,
  reconcileIdentityEditorDraft,
} from "@/lib/storeIdentityDraft";
import {
  type StoreIdentitySnapshot,
  sameRawStoreIdentity,
} from "@/lib/storeIdentitySnapshot";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Phase =
  | "idle"
  | "loading"
  | "error"
  | "incomplete"
  | "editing"
  | "preparing"
  | "uploading"
  | "verifying"
  | "saving"
  | "checking"
  | "syncing"
  | "pending"
  | "conflict";
interface EditorState {
  scope: string;
  phase: Phase;
  draft?: IdentityEditorDraft;
  intent?: StoreIdentityIntent;
  current?: StoreIdentitySnapshot;
  message?: string;
  saveStatus?: "confirmed" | "rejected";
  progress?: { uploadedBytes: number; totalBytes: number };
}
export type IdentityUploadTarget =
  | { kind: "app-icons" }
  | { kind: "asset"; roles: readonly IdentityAssetRole[] }
  | { kind: "source-add" }
  | { kind: "source-replace"; index: number };
function ehAlvoDeLogo(target: IdentityUploadTarget): boolean {
  return target.kind === "asset" && papeisSaoLogo(target.roles);
}

const FALHA_GENERICA =
  "Não foi possível conferir esta imagem. Confira o formato e as dimensões e tente novamente.";

// Uma frase por causa que a lojista consegue corrigir. O que o sistema não
// reconhece (ou não sabe dizer a causa) fica com a frase genérica.
function mensagemDaFalhaDeImagem(
  code: unknown,
  logo: boolean,
): string | undefined {
  switch (code) {
    case "IDENTITY_IMAGE_SIZE":
      return logo
        ? "Essa imagem é grande demais. Para a logo, fotos vão até 50 MB; SVG e ícones, até 20 MB. Escolha uma menor e tente de novo."
        : "Essa imagem passa de 20 MB. Escolha uma menor e tente de novo.";
    case "IDENTITY_IMAGE_FORMAT":
      return "Esse arquivo não é uma imagem que o painel aceita. Use o tipo indicado abaixo do botão (por exemplo PNG ou JPEG).";
    case "IDENTITY_IMAGE_DIMENSIONS":
      return "As medidas dessa imagem não servem para este campo. Confira o tamanho indicado abaixo do botão.";
    case "IDENTITY_IMAGE_DECODE":
      return "Não conseguimos abrir essa imagem. Ela pode estar danificada; salve de novo como PNG ou JPEG e tente outra vez.";
    case "IDENTITY_IMAGE_TIMEOUT":
      return "A imagem demorou demais para ser lida. Tente de novo ou escolha uma menor.";
    default:
      return undefined;
  }
}

const pendingMessage =
  "A confirmação está pendente. A gravação pode ter ocorrido. Confira novamente antes de salvar.";
const conflictMessage =
  "Outra configuração foi encontrada. Seu rascunho está preservado.";
const savedMessage =
  "Identidade salva no cadastro. A abertura, os ícones e o compartilhamento acompanham a próxima atualização do aplicativo.";
const busyPhases: readonly Phase[] = [
  "loading",
  "preparing",
  "uploading",
  "verifying",
  "saving",
  "checking",
];

// O fundo do maskable é pintado com a cor principal, e o canvas ignora em
// silêncio um fillStyle inválido e fica preto. A cor do rascunho vale se passar
// pela regra da loja; senão vale a salva; sem nenhuma válida, não há ícone.
function appIconColor(draft: IdentityEditorDraft): string | null {
  for (const candidate of [
    draft.fields.primaryColor,
    draft.expected.identity.primary_color ?? "",
  ]) {
    const color = validaCorDaLoja(candidate);
    if (color.ok) return color.cor;
  }
  return null;
}

export function useStoreIdentityEditor(active = true) {
  const auth = useAuth();
  const { refresh, config } = useStore();
  let origin = "";
  try {
    origin = normalizeSupabaseOrigin(lerSupabaseUrl());
  } catch {
    /* invalid environment is not an editable store */
  }
  const userId = auth.user?.id ?? "";
  const allowed =
    auth.isAdmin &&
    auth.adminStatus === "admin" &&
    !!userId &&
    auth.session?.user.id === userId;
  const scope = `${origin}|${userId}|${allowed}`;
  const latest = useRef({ auth, origin, userId, allowed, active, refresh });
  const mounted = useRef(false);
  const operation = useRef<{
    controller: AbortController;
    kind: Phase;
    fromPhase: Phase;
    id: number;
  } | null>(null);
  const generation = useRef({ value: 0 });
  const model = useRef<EditorState>({ scope, phase: "idle" });
  const [rendered, setRendered] = useState(model.current);

  // Commit-time context is checked again by every transport and final UI continuation.
  useLayoutEffect(() => {
    latest.current = { auth, origin, userId, allowed, active, refresh };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    if (model.current.scope !== scope) model.current = { scope, phase: "idle" };
    setRendered(model.current);
    const clock = generation.current;
    return () => {
      mounted.current = false;
      const previous = operation.current;
      operation.current = null;
      clock.value++;
      previous?.controller.abort();
      if (previous) {
        const old = model.current;
        if (
          previous.kind === "saving" ||
          (previous.kind === "checking" && previous.fromPhase === "pending")
        ) {
          model.current = { ...old, phase: "pending", message: pendingMessage };
        } else if (
          previous.kind === "checking" &&
          previous.fromPhase === "conflict"
        ) {
          model.current = {
            ...old,
            phase: "conflict",
            message: conflictMessage,
            progress: undefined,
          };
        } else {
          model.current = {
            ...old,
            phase: old.draft ? (old.current ? "conflict" : "editing") : "idle",
            progress: undefined,
          };
        }
      }
    };
  }, [scope, active]);

  function publish(next: EditorState) {
    model.current = next;
    if (mounted.current) setRendered(next);
  }
  function start(kind: Phase) {
    const context = latest.current;
    if (
      !mounted.current ||
      !context.active ||
      !context.allowed ||
      !context.origin ||
      operation.current
    )
      return null;
    const op = {
      controller: new AbortController(),
      kind,
      fromPhase: model.current.phase,
      id: ++generation.current.value,
    };
    operation.current = op;
    const isCurrent = () => {
      const now = latest.current;
      return (
        mounted.current &&
        operation.current === op &&
        generation.current.value === op.id &&
        !op.controller.signal.aborted &&
        now.active &&
        now.allowed &&
        now.userId === context.userId &&
        now.origin === context.origin &&
        now.auth.session?.user.id === context.userId
      );
    };
    const options: IdentityAdminOptions = {
      supabaseUrl: context.origin,
      publicKey: lerChaveSupabase(),
      userId: context.userId,
      signal: op.controller.signal,
      isCurrent,
      authorize: async () => {
        const session = latest.current.auth.session;
        if (!isCurrent() || !session || session.user.id !== context.userId)
          throw new Error("IDENTITY_EDITOR_SESSION");
        return { userId: session.user.id, accessToken: session.access_token };
      },
    };
    publish({
      ...model.current,
      phase: kind,
      saveStatus: undefined,
      message: undefined,
      progress: undefined,
    });
    return { options, isCurrent, origin: context.origin };
  }
  function finish(next: EditorState) {
    operation.current = null;
    publish(next);
  }
  function confirmed(
    snapshot: StoreIdentitySnapshot,
    readback: boolean,
    operationOrigin: string,
  ) {
    const draft = createIdentityEditorDraft(snapshot, operationOrigin);
    finish({
      scope: model.current.scope,
      phase: "editing",
      draft,
      saveStatus: "confirmed",
      message: readback
        ? `Esta identidade está salva no cadastro. ${savedMessage.split(". ").slice(1).join(". ")}`
        : savedMessage,
    });
    // Refresh only presents the already confirmed write; its result is not proof.
    try {
      void Promise.resolve(latest.current.refresh({ onlyConfig: true })).catch(
        () => undefined,
      );
    } catch {
      /* saved state remains confirmed */
    }
  }
  async function read() {
    const before = model.current;
    const checking = before.phase === "pending" || before.phase === "conflict";
    const op = start(checking ? "checking" : "loading");
    if (!op) return;
    try {
      const current = await readAdminStoreIdentity(op.options);
      if (!op.isCurrent()) return;
      if (checking) {
        if (
          before.intent &&
          sameRawStoreIdentity(current.identity, before.intent.desired)
        )
          confirmed(current, true, op.origin);
        else
          finish({
            ...before,
            phase: "conflict",
            current,
            message: conflictMessage,
          });
      } else {
        let draft: IdentityEditorDraft;
        try {
          draft = createIdentityEditorDraft(current, op.origin);
        } catch {
          finish({
            scope: before.scope,
            phase: "incomplete",
            message: "A identidade desta loja precisa da preparação inicial.",
          });
          return;
        }
        finish({ scope: before.scope, phase: "editing", draft });
      }
    } catch {
      if (!op.isCurrent()) return;
      finish({
        ...before,
        phase: checking ? before.phase : "error",
        message: checking
          ? `${before.phase === "pending" ? pendingMessage : conflictMessage} Não foi possível conferir agora.`
          : "Não foi possível carregar a identidade da loja.",
      });
    }
  }
  // A cidade e a UF da loja são gravadas pelo Endereço (Minha loja), por fora
  // deste editor — mas continuam no pacote de 8 chaves da `save_store_identity`,
  // que compara a fotografia INTEIRA. Sem reler, o próximo "Salvar identidade"
  // (a cor, por exemplo) levaria a cidade ANTIGA: reverteria o endereço ou
  // cairia em conflito. Releitura silenciosa: rascunho limpo → fotografia nova;
  // rascunho com edição → a edição fica e o resto adota a fotografia nova (a
  // mesma conciliação do "Revisar meu rascunho", sem esperar o clique).
  async function syncExternalLocation() {
    const before = model.current;
    if (before.phase !== "editing" || !before.draft) return;
    const op = start("syncing");
    if (!op) return;
    try {
      const current = await readAdminStoreIdentity(op.options);
      if (!op.isCurrent()) return;
      const draft = identityEditorDraftIsDirty(before.draft, op.origin)
        ? reconcileIdentityEditorDraft(before.draft, current, op.origin)
        : createIdentityEditorDraft(current, op.origin);
      finish({ scope: before.scope, phase: "editing", draft });
    } catch {
      if (!op.isCurrent()) return;
      // Não deu para reler: o rascunho fica como estava; se a cidade mudou de
      // fato, o servidor recusa o salvamento e o fluxo de conflito resolve.
      finish({ ...before, phase: "editing", message: undefined });
    }
  }
  const estavaAtivo = useRef(active);
  useEffect(() => {
    const voltou = active && !estavaAtivo.current;
    estavaAtivo.current = active;
    // As telas secundárias remontam ao navegar (AdminArea, key=currentView).
    // Se o consumidor só alternar active sem desmontar, reler concilia a
    // fotografia nova sem apagar a escolha local, como já ocorre com cidade/UF.
    if (voltou && allowed && origin && model.current.phase === "editing")
      void syncExternalLocation();
    if (active && allowed && origin && model.current.phase === "idle")
      void read();
    // The operation reads the latest committed session, not a captured access token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, allowed, origin, scope]);

  function editable() {
    return (
      mounted.current &&
      latest.current.active &&
      latest.current.allowed &&
      !operation.current &&
      model.current.phase === "editing" &&
      !!model.current.draft
    );
  }
  function change(change: IdentityDraftChange) {
    if (!editable()) return;
    try {
      publish({
        ...model.current,
        saveStatus: undefined,
        draft: changeIdentityEditorDraft(
          model.current.draft!,
          change,
          latest.current.origin,
        ),
        message: undefined,
      });
    } catch {
      publish({
        ...model.current,
        message:
          "Não foi possível aplicar esta escolha. Confira o formato, as dimensões e as fontes guardadas.",
      });
    }
  }
  function setField(key: keyof IdentityDraftFields, value: string) {
    const draft = model.current.draft;
    if (draft)
      change({ kind: "fields", fields: { ...draft.fields, [key]: value } });
  }
  async function upload(file: File, target: IdentityUploadTarget) {
    if (!editable()) return;
    const before = model.current;
    const iconColor =
      target.kind === "app-icons" ? appIconColor(before.draft!) : null;
    if (target.kind === "app-icons" && !iconColor) {
      publish({
        ...before,
        message:
          "Escolha a cor do app (Ajustes → Aparência do app → Cor do app) antes de enviar o ícone.",
      });
      return;
    }
    const op = start("preparing");
    if (!op) return;
    try {
      const { prepareIdentityImage, prepareIdentityAppIcons } = await import(
        "@/lib/prepareIdentityImage"
      );
      if (!op.isCurrent()) return;
      if (target.kind === "app-icons") {
        const prepared = await prepareIdentityAppIcons(file, {
          signal: op.options.signal,
          primaryColor: iconColor!,
          logoUrl: `${op.origin}/storage/v1/object/public/branding/${before.draft!.assets.header.path}`,
        });
        if (!op.isCurrent()) return;
        const candidates = Object.fromEntries(
          APP_ICON_ROLES.map((role) => {
            // role belongs to APP_ICON_ROLES.
            // eslint-disable-next-line security/detect-object-injection
            const { asset } = prepared[role];
            return [
              role,
              {
                asset,
                url: `${op.origin}/storage/v1/object/public/branding/${asset.path}`,
              },
            ];
          }),
        ) as Record<AppIconRole, VerifiedPublicIdentityAsset>;
        changeIdentityEditorDraft(
          before.draft!,
          { kind: "app-icons", uploaded: candidates },
          op.origin,
        );
        const { uploadIdentityImage } = await import(
          "@/lib/uploadIdentityImage"
        );
        if (!op.isCurrent()) return;
        publish({ ...model.current, phase: "uploading" });
        const uploaded = new Map<string, VerifiedPublicIdentityAsset>();
        for (const role of APP_ICON_ROLES) {
          // role belongs to APP_ICON_ROLES.
          // eslint-disable-next-line security/detect-object-injection
          const image = prepared[role];
          if (!uploaded.has(image.asset.path)) {
            uploaded.set(
              image.asset.path,
              await uploadIdentityImage(image, {
                ...op.options,
                onProgress: (progress) => {
                  if (op.isCurrent())
                    publish({
                      ...model.current,
                      phase:
                        progress.stage === "verifying"
                          ? "verifying"
                          : "uploading",
                      progress,
                    });
                },
              }),
            );
            if (!op.isCurrent()) return;
          }
          // role belongs to APP_ICON_ROLES.
          // eslint-disable-next-line security/detect-object-injection
          candidates[role] = uploaded.get(image.asset.path)!;
        }
        finish({
          ...before,
          phase: "editing",
          draft: changeIdentityEditorDraft(
            before.draft!,
            { kind: "app-icons", uploaded: candidates },
            op.origin,
          ),
          message:
            "Ícones conferidos no rascunho. Salve a identidade para usar esta escolha.",
        });
        return;
      }
      const prepared = await prepareIdentityImage(file, {
        signal: op.options.signal,
        ...(ehAlvoDeLogo(target) ? { reduzirParaLogo: true } : {}),
      });
      if (!op.isCurrent()) return;
      const candidate = {
        asset: prepared.asset,
        url: `${op.origin}/storage/v1/object/public/branding/${prepared.asset.path}`,
      };
      // Validation only. No candidate is stored before the real public byte check.
      changeIdentityEditorDraft(
        before.draft!,
        { ...target, uploaded: candidate },
        op.origin,
      );
      const { uploadIdentityImage } = await import("@/lib/uploadIdentityImage");
      if (!op.isCurrent()) return;
      publish({ ...model.current, phase: "uploading" });
      const uploaded = await uploadIdentityImage(prepared, {
        ...op.options,
        onProgress: (progress) => {
          if (op.isCurrent())
            publish({
              ...model.current,
              phase: progress.stage === "verifying" ? "verifying" : "uploading",
              progress,
            });
        },
      });
      if (!op.isCurrent()) return;
      finish({
        ...before,
        phase: "editing",
        draft: changeIdentityEditorDraft(
          before.draft!,
          { ...target, uploaded },
          op.origin,
        ),
        message:
          "Imagem conferida no rascunho. Salve a identidade para usar esta escolha.",
      });
    } catch (error) {
      if (!op.isCurrent()) return;
      const isOg = target.kind === "asset" && target.roles.includes("og");
      // O módulo do envio é carregado sob demanda: a classe não entra no bundle
      // principal, então o erro dele se reconhece pelo nome e pelo código.
      const code =
        error instanceof Error && error.name === "IdentityImageUploadError"
          ? (error as Error & { code?: unknown }).code
          : undefined;
      finish({
        ...before,
        phase: "editing",
        message:
          error instanceof Error &&
          error.name === "IdentityImageError" &&
          (error as Error & { code?: unknown }).code ===
            "IDENTITY_IMAGE_ANIMATED_WEBP"
            ? isOg
              ? "Esse WebP é animado. Envie a arte de compartilhamento em PNG, 1200 × 630."
              : "Esse WebP é animado. Envie uma versão estática (PNG, JPEG, WebP sem animação ou SVG)."
            : code === "IDENTITY_UPLOAD_SESSION"
              ? "Sua sessão expirou. Entre de novo e tente enviar."
              : code === "IDENTITY_UPLOAD_NETWORK" ||
                  code === "IDENTITY_UPLOAD_TIMEOUT" ||
                  code === "IDENTITY_UPLOAD_UNCONFIRMED"
                ? "Não conseguimos enviar a imagem. Confira sua internet e tente de novo; o arquivo não tem problema."
                : isOg && file.type !== "image/png"
                  ? "A arte de compartilhamento precisa ser PNG, 1200 x 630."
                  : (error instanceof Error &&
                      error.name === "IdentityImageError" &&
                      mensagemDaFalhaDeImagem(
                        (error as Error & { code?: unknown }).code,
                        ehAlvoDeLogo(target),
                      )) ||
                    FALHA_GENERICA,
      });
    }
  }
  function cancelUpload() {
    const op = operation.current;
    if (!op || op.kind !== "preparing") return;
    operation.current = null;
    generation.current.value++;
    op.controller.abort();
    publish({
      ...model.current,
      phase: "editing",
      progress: undefined,
      message: "Envio cancelado. A imagem anterior permanece no rascunho.",
    });
  }
  async function save(onlyPrimaryColor = false): Promise<boolean> {
    if (!editable()) return false;
    const before = model.current;
    const color = validaCorDaLoja(before.draft!.fields.primaryColor);
    if (!color.ok) {
      publish({
        ...before,
        message:
          color.motivo === "preto"
            ? "Preto puro não funciona bem como cor do app. Escolha outro tom em Ajustes → Aparência do app → Cor do app."
            : "Confira a cor em Ajustes → Aparência do app → Cor do app. Use o formato #RRGGBB.",
      });
      return false;
    }
    let intent: StoreIdentityIntent;
    try {
      intent = buildIdentityEditorIntent(before.draft!, latest.current.origin);
      if (onlyPrimaryColor) {
        // A tela de cor não edita nome, endereço ou imagens. Reenvia as oito
        // chaves EXATAS da fotografia; nem a normalização do codec pode tocá-las.
        intent = {
          expected: intent.expected,
          desired: { ...intent.expected.identity, primary_color: color.cor },
        };
      }
    } catch (error) {
      publish({
        ...before,
        message:
          error instanceof IdentityDraftError &&
          error.code === "IDENTITY_DRAFT_NAME_REQUIRED"
            ? "Escreva o nome da loja (até 160 letras)."
            : "Confira nome, cidade, estado e cores no formato #RRGGBB antes de salvar.",
      });
      return false;
    }
    const op = start("saving");
    if (!op) return false;
    publish({ ...model.current, intent });
    try {
      const result = await saveAdminStoreIdentity(intent, op.options);
      if (!op.isCurrent()) return false;
      switch (result.status) {
        case "confirmed":
          confirmed(result.snapshot, result.source === "readback", op.origin);
          return true;
        case "pending":
          finish({
            ...before,
            intent,
            phase: "pending",
            message: pendingMessage,
          });
          break;
        case "conflict":
          finish({
            ...before,
            intent,
            phase: "conflict",
            current: result.source === "readback" ? result.current : undefined,
            message: conflictMessage,
          });
          break;
        case "rejected":
          finish({
            ...before,
            phase: "editing",
            saveStatus: "rejected",
            message:
              "A identidade não foi gravada. Confira os dados e o acesso de administrador antes de tentar novamente.",
          });
          break;
      }
    } catch {
      if (!op.isCurrent()) return false;
      // Unexpected failures are conservative: only a fresh read can disambiguate.
      finish({ ...before, intent, phase: "pending", message: pendingMessage });
    }
    return false;
  }
  function resolveConflict(keepDraft: boolean) {
    const before = model.current;
    if (
      !mounted.current ||
      !latest.current.active ||
      !latest.current.allowed ||
      operation.current ||
      before.phase !== "conflict" ||
      !before.current ||
      !before.draft
    )
      return;
    try {
      const draft = keepDraft
        ? reconcileIdentityEditorDraft(
            before.draft,
            before.current,
            latest.current.origin,
          )
        : createIdentityEditorDraft(before.current, latest.current.origin);
      finish({
        scope: before.scope,
        phase: "editing",
        draft,
        message: keepDraft
          ? "Rascunho revisado. Confira as prévias e salve novamente."
          : "Configuração atual carregada. O rascunho anterior foi descartado.",
      });
    } catch {
      publish({
        ...before,
        message:
          "A configuração atual precisa da preparação inicial. Seu rascunho está preservado.",
      });
    }
  }
  function discard() {
    if (editable())
      publish({
        scope: model.current.scope,
        phase: "editing",
        draft: createIdentityEditorDraft(
          model.current.draft!.expected,
          latest.current.origin,
        ),
      });
  }
  function keepSource(uploaded: VerifiedPublicIdentityAsset) {
    change({ kind: "source-add", uploaded });
  }

  const state =
    rendered.scope === scope && allowed && origin
      ? rendered
      : { scope, phase: "idle" as const };
  // Cidade/UF do config mudaram por fora (o Endereço gravou)? Reler uma vez por
  // valor novo; se o rascunho já tem esses valores, não há o que reler.
  const cidadeEUf = `${config.storeCity ?? ""}\u0000${config.storeState ?? ""}`;
  const cidadeEUfConferida = useRef(cidadeEUf);
  useEffect(() => {
    if (cidadeEUfConferida.current === cidadeEUf) return;
    if (!active || !allowed || !state.draft || state.phase !== "editing")
      return;
    cidadeEUfConferida.current = cidadeEUf;
    const guardada = state.draft.expected.identity;
    if (
      (guardada.store_city ?? "") === (config.storeCity ?? "") &&
      (guardada.store_state ?? "") === (config.storeState ?? "")
    )
      return;
    void syncExternalLocation();
    // `syncExternalLocation` lê o modelo mais novo por ref; só estes sinais a disparam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cidadeEUf,
    active,
    allowed,
    state.phase,
    state.draft,
    config.storeCity,
    config.storeState,
  ]);
  const busy = busyPhases.includes(state.phase);
  const dirty =
    !!state.draft &&
    (busy ||
      state.phase === "pending" ||
      state.phase === "conflict" ||
      identityEditorDraftIsDirty(state.draft, origin));
  return {
    ...state,
    origin,
    allowed,
    active,
    busy,
    dirty,
    locked: busy || !active || !allowed || state.phase !== "editing",
    read,
    setField,
    upload,
    cancelUpload,
    save: () => save(),
    savePrimaryColor: () => save(true),
    resolveConflict,
    discard,
    keepSource,
    removeSource: (index: number) => change({ kind: "source-remove", index }),
  };
}
