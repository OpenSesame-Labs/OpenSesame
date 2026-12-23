import type { Ref } from "react";
import { IconKey } from "../../components/IconKey.js";
import { IconSettings } from "../../components/Icons.js";

export function SignInConfigurationNote({
  shown,
  keyRef,
  onConfigure,
}: {
  shown: boolean;
  keyRef: Ref<HTMLButtonElement>;
  onConfigure: () => void;
}) {
  if (!shown) return null;
  return (
    <div className="note unlock__unset">
      <span>
        No sign-in provider is set up on this device yet. Your vault does not
        need one.
      </span>
      <IconKey
        label="Set up a sign-in provider"
        small
        keyRef={keyRef}
        onClick={onConfigure}
      >
        <IconSettings size={16} />
      </IconKey>
    </div>
  );
}
