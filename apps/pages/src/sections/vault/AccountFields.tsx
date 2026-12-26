import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import type { AccountItem } from "@opensesame/vault-core";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { AccountMethods } from "./AccountMethods.js";
import { AccountWebsites } from "./AccountWebsites.js";
import { ResetEmailField } from "./ResetEmailField.js";
import { Scanned } from "./ScanFillControl.js";

/** The account editor's own fields: sites, who it is, how it opens, the reset mailbox. */
export function AccountFields({
  draft,
  liveRoll,
  onPatch,
}: {
  draft: AccountItem;
  liveRoll: boolean;
  onPatch: (changes: Partial<AccountItem>) => void;
}) {
  const usernameGuide = useGuideTarget<HTMLInputElement>(
    "item.editor.username",
  );

  return (
    <div className="editor__grid">
      <AccountWebsites
        uris={draft.uris}
        onChange={(uris) => onPatch({ uris })}
      />
      <div className="field">
        <label htmlFor="username">Username / ID</label>
        <Scanned fieldId="username" label="username">
          <input
            id="username"
            ref={usernameGuide}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            maxLength={FIELD_LIMITS.line}
            placeholder="Enter username or email"
            value={draft.username}
            onChange={(event) => onPatch({ username: event.target.value })}
          />
        </Scanned>
      </div>
      <AccountMethods
        account={draft}
        liveRoll={liveRoll}
        onMethods={(methods) => onPatch({ methods })}
      />
      <ResetEmailField
        emailId={draft.resetEmailId}
        onChange={(resetEmailId) => onPatch({ resetEmailId })}
      />
    </div>
  );
}
