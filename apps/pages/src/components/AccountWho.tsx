import type { useAccount } from "../bindings/account.js";
import { brandFor } from "../screens/unlock/ProviderBrand.js";
import { IconUser } from "./Icons.js";

/** Who is signed in, at the head of the account menu. */
export function AccountWho({
  account,
  person,
}: {
  account: NonNullable<ReturnType<typeof useAccount>>;
  person: string;
}) {
  const brand = account.providerId ? brandFor(account.providerId) : null;
  return (
    <div className="account-switcher__who">
      <span className="who__mark" aria-hidden="true">
        {brand ? <brand.Icon size={16} /> : <IconUser size={16} />}
      </span>
      <span className="who__body">
        <span className="who__name">{person}</span>
        <span className="who__sub">
          {account.guest ? "Temporary account" : account.detail}
        </span>
      </span>
    </div>
  );
}
