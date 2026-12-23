/**
 * Official provider brand treatments for the social sign-in buttons.
 *
 * Each provider's guidelines prescribe the mark, the colors, and the shape of
 * the button — so the map below is data, not design: a known provider gets its
 * official button, an unknown one falls back to the plain house style. The
 * marks are single-path reproductions of the assets the providers publish for
 * exactly this use (sign-in buttons).
 */

import type { TrustedUpstream } from "@opensesame/app-core/lib/federation.js";
import type { ReactElement } from "react";

type BrandIcon = (props: { size?: number }) => ReactElement;

export type ProviderBrand = {
  /** What the button says after "Continue with". */
  label: string;
  className: string;
  Icon: BrandIcon;
};

function GoogleG({ size = 18 }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12c0-6.627,5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24c0,11.045,8.955,20,20,20c11.045,0,20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z"
      />
      <path
        fill="#FF3D00"
        d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.202,0-9.619-3.317-11.283-7.946l-6.522,5.025C9.505,39.556,16.227,44,24,44z"
      />
      <path
        fill="#1976D2"
        d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571c0.001-0.001,0.002-0.001,0.003-0.002l6.19,5.238C36.971,39.205,44,34,44,24C44,22.659,43.862,21.35,43.611,20.083z"
      />
    </svg>
  );
}

function GitHubMark({ size = 18 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function AppleLogo({ size = 18 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

function MicrosoftLogo({ size = 18 }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 23 23" aria-hidden="true">
      <path fill="#f35325" d="M1 1h10v10H1z" />
      <path fill="#81bc06" d="M12 1h10v10H12z" />
      <path fill="#05a6f0" d="M1 12h10v10H1z" />
      <path fill="#ffba08" d="M12 12h10v10H12z" />
    </svg>
  );
}

const GOOGLE: ProviderBrand = {
  label: "Google",
  className: "signin__provider--google",
  Icon: GoogleG,
};

const BRANDS: ReadonlyMap<string, ProviderBrand> = new Map([
  ["google", GOOGLE],
  ["shoo", GOOGLE],
  [
    "github",
    {
      label: "GitHub",
      className: "signin__provider--github",
      Icon: GitHubMark,
    },
  ],
  [
    "apple",
    {
      label: "Apple",
      className: "signin__provider--apple",
      Icon: AppleLogo,
    },
  ],
  [
    "microsoft",
    {
      label: "Microsoft",
      className: "signin__provider--microsoft",
      Icon: MicrosoftLogo,
    },
  ],
  // No "mock" entry on purpose: the loopback development IdP is plumbing for
  // local stacks and contract tests, never a sign-in road this UI offers.
]);

/** The official treatment for a catalog provider id, if one exists. */
export function brandFor(providerId: string): ProviderBrand | null {
  return BRANDS.get(providerId.trim().toLowerCase()) ?? null;
}

/** What the compiled-in broker signs people in with, by its own name. */
export function upstreamName(upstream: TrustedUpstream): string {
  const kind = upstream.accountKind;
  return (
    brandFor(upstream.id)?.label ?? kind.charAt(0).toUpperCase() + kind.slice(1)
  );
}

/** One provider to add, in setup's list. `on` where picking it opens a form. */
export function ProviderChoice({
  name,
  kind,
  on,
  disabled,
  onPick,
}: {
  name: string;
  kind: string;
  on?: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className={on ? "preset__opt is-on" : "preset__opt"}
      aria-pressed={on}
      disabled={disabled}
      onClick={onPick}
    >
      <span className="preset__name">{name}</span>
      <span className="preset__kind">{kind}</span>
    </button>
  );
}
