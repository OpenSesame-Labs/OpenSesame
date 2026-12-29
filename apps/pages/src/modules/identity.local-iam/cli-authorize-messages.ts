export const CLI_AUTHORIZE_LOAD_BLOCKED =
  "Terminal pairing is optional and blocked on this site. Use a passkey on your own installation.";
export const CLI_AUTHORIZE_LOAD_UNREADABLE = "Couldn't check for CLI requests.";
/** The passkey commit on a deployment that can reach a local CLI. */
export const CLI_AUTHORIZE_PASSKEY_NAME = "Authorize with passkey";
export const CLI_AUTHORIZE_PASSKEY_MISSING =
  "Pair this browser again to approve requests with a passkey.";
export const CLI_AUTHORIZE_PASSKEY_UNSUPPORTED =
  "Use a browser that supports passkeys to approve this request.";

export const CLI_AUTHORIZE_RESPOND_UNREACHABLE =
  "The approval service could not be reached.";

export function cliAuthorizeRespondMessage(status: string): string {
  switch (status) {
    case "wrongSession":
      return "This passkey wasn’t accepted. Try the one you paired with.";
    case "expired":
      return "That request expired.";
    case "cli_app_pairing_required":
      return "Pairing is missing. Pair again before approving.";
    case "origin_required":
      return "Open the website you paired with.";
    default:
      return "Couldn’t approve the request. Try again.";
  }
}
