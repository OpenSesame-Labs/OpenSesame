import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import type { AccountItem } from "@opensesame/vault-core";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { AccountMethods } from "./AccountMethods.js";
import { AccountWebsites } from "./AccountWebsites.js";
import { ResetEmailField } from "./ResetEmailField.js";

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
  // A walkthrough may point at the username; it never types into it.
  const usernameGuide = useGuideTarget<HTMLInputElement>(
    "item.editor.username",
    { ready: Boolean(draft.username.trim()) },
  );
  return (
    <div className="editor__grid">
      <AccountWebsites
        uris={draft.uris}
        onChange={(uris) => onPatch({ uris })}
      />
      <div className="field">
        <label htmlFor="username">Username / ID</label>
        <input
          id="username"
          placeholder="Enter your username or email"
          ref={usernameGuide}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          maxLength={FIELD_LIMITS.line}
          value={draft.username}
          onChange={(event) => onPatch({ username: event.target.value })}
        />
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
