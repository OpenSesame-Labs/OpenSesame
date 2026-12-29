import { isAiConnectionProvider } from "@opensesame/app-core/lib/ai-connections/presets.js";
/**
 * Add a model provider (ADR 0192): a name, a key, a test that saves nothing,
 * and a save that proves the key first. It is the whole of connecting one — no
 * page, no method to choose, no scope to read — over the catalog the tile came
 * from. The key is encrypted on this device and is sent only to the host its
 * verify request names (`key-hosts.ts`).
 */
import { modelProtocolLabel } from "@opensesame/app-core/lib/ai-model-provider.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { type RefCallback, type RefObject, useCallback, useRef } from "react";
import { CeremonySheet } from "../../../components/CeremonySheet.js";
import { CeremonyShell } from "../../../components/CeremonyShell.js";
import { FieldShell } from "../../../components/FieldShell.js";
import { IconKey } from "../../../components/IconKey.js";
import { IconConnection, IconPlay } from "../../../components/Icons.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useGuideTarget } from "../../../tutorial/registry/react.jsx";
import { NativeInputFields } from "../connect/NativeConnectorFields.js";
import { nativeFieldValues } from "../connect/native-connector-ui-values.js";
import { AiConnectionPanels } from "./AiConnectionPanels.js";
import type { AiSheetTarget } from "./ai-provider-sheet-target.js";
import { verifyHost } from "./key-hosts.js";
import { type KeyTest, useAiProviderForm } from "./use-ai-provider-form.js";

function testMark(test: KeyTest) {
  if (test.kind === "passed") return { tone: "ok" as const, label: test.label };
  if (test.kind === "failed") return { tone: "err" as const, label: test.text };
  return null;
}

function usePasswordInitialFocus(): readonly [
  RefObject<HTMLElement | null>,
  RefCallback<HTMLDivElement>,
] {
  const password = useRef<HTMLElement | null>(null);
  const fields = useCallback<RefCallback<HTMLDivElement>>((node) => {
    password.current =
      node && !window.matchMedia?.("(pointer: coarse)").matches
        ? node.querySelector<HTMLElement>('input[type="password"]')
        : null;
  }, []);
  return [password, fields] as const;
}

function TestRow({
  test,
  disabled,
  onTest,
}: {
  test: KeyTest;
  disabled: boolean;
  onTest: () => void;
}) {
  const mark = testMark(test);
  return (
    <div className="ai-sheet__test">
      <IconKey label="Test connection" disabled={disabled} onClick={onTest}>
        <IconPlay size={16} />
      </IconKey>
      {mark ? <StatusMark tone={mark.tone} label={mark.label} /> : null}
    </div>
  );
}

function LegacyAiProviderSheet({
  target,
  onClose,
  onConnected,
  onFlash,
}: {
  target: AiSheetTarget;
  onClose: () => void;
  onConnected: (flash: Flash) => void;
  onFlash: (flash: Flash) => void;
}) {
  const { provider, method } = target;
  const form = useAiProviderForm({ target, onConnected, onFlash });
  // The sheet is this provider's page: a tour waits for it to open.
  const pageRef = useGuideTarget<HTMLFormElement>("connections.page");
  const [keyRef, fieldsRef] = usePasswordInitialFocus();
  // The key is what the person came to paste, so it takes the focus — except
  // on a touch screen, where a keyboard that rises unasked covers the sheet.
  const host = verifyHost(
    provider.id,
    nativeFieldValues(method.fields, form.values, false),
  );
  const protocol = modelProtocolLabel(provider.id);
  const facts = [
    ...(host ? [{ key: "Sent to", value: host }] : []),
    ...(protocol ? [{ key: "Speaks", value: protocol }] : []),
    { key: "Kept", value: "encrypted on this device" },
  ];
  return (
    <CeremonySheet
      title="Connect a model provider"
      mark={<IconConnection size={20} />}
      onClose={onClose}
      initialFocus={keyRef}
    >
      <form
        ref={pageRef}
        aria-label={`Connect ${provider.displayName}`}
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <CeremonyShell
          ok={form.failure === ""}
          name={provider.displayName}
          facts={facts}
          primary={{
            label: "Save connection",
            submit: true,
            busy: form.busy,
            disabled: !form.ready,
            onClick: () => void form.save(),
          }}
        >
          <FieldShell
            id="ai-provider-name"
            label="Name"
            autoComplete="off"
            value={form.name}
            disabled={form.busy}
            onValueChange={form.setName}
          />
          <div ref={fieldsRef}>
            <NativeInputFields
              fields={method.fields}
              values={form.values}
              onChange={form.setValue}
            />
          </div>
          {form.canTest ? (
            <TestRow
              test={form.test}
              disabled={!form.ready}
              onTest={() => void form.runTest()}
            />
          ) : null}
        </CeremonyShell>
      </form>
    </CeremonySheet>
  );
}

export function AiProviderSheet(
  props: Parameters<typeof LegacyAiProviderSheet>[0],
) {
  if (!isAiConnectionProvider(props.target.provider.id))
    return <LegacyAiProviderSheet {...props} />;
  return <SharedAiProviderSheet {...props} />;
}

function SharedAiProviderSheet(
  props: Parameters<typeof LegacyAiProviderSheet>[0],
) {
  const [key, fields] = usePasswordInitialFocus();
  // The sheet is this provider's page: a tour waits for it to open.
  const page = useGuideTarget<HTMLDivElement>("connections.page");
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      fields(node);
      page(node);
    },
    [fields, page],
  );
  return (
    <CeremonySheet
      title="Connect a model provider"
      mark={<IconConnection size={20} />}
      onClose={props.onClose}
      initialFocus={key}
    >
      <div ref={ref}>
        <AiConnectionPanels
          providerId={props.target.provider.id}
          inSheet
          onFlash={props.onFlash}
          onChanged={() =>
            props.onConnected({
              tone: "ok",
              text: "AI connection verified and saved in this vault.",
            })
          }
        />
      </div>
    </CeremonySheet>
  );
}
