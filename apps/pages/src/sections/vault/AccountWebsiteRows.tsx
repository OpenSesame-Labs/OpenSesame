import {
  hasWebsiteRule,
  loginWebsiteLink,
} from "@opensesame/app-core/lib/vault/website-pattern.js";
import { type AccountItem, hostOf } from "@opensesame/vault-core";
import { CopyButton, FieldRow } from "../../components/FieldRow.js";
import { IconExternal } from "../../components/Icons.js";

/** The websites an account lives at, each with its match rule, an open key and a copy key. */
export function AccountWebsiteRows({
  item,
  copying: { copied, failed, copy },
}: {
  item: AccountItem;
  copying: {
    copied: string | null;
    failed: string | null;
    copy: (key: string, value: string) => Promise<void>;
  };
}) {
  const websites = item.uris.filter(hasWebsiteRule);
  return (
    <>
      <section className="detail__group">
        <h2 className="detail__grouphead">Websites</h2>
        {websites.length === 0 ? (
          <FieldRow label="Match: wildcard">
            <span className="frow__value">All domains</span>
          </FieldRow>
        ) : null}
        {websites.map((uri) => {
          const href = loginWebsiteLink(uri);
          return (
            <FieldRow
              key={uri.id}
              label={
                uri.match === "wildcard" && uri.uri === "*"
                  ? "All domains"
                  : `Match: ${uri.match === "domain" || uri.match === "host" ? hostOf(uri.uri) : uri.match}`
              }
              actions={
                <>
                  {href ? (
                    <a
                      className="icon-btn"
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      aria-label={`Open ${hostOf(uri.uri) || uri.uri}`}
                      title="Open in a new tab"
                    >
                      <IconExternal size={17} />
                    </a>
                  ) : null}
                  <CopyButton
                    value={uri.uri}
                    label="address"
                    fieldKey={`uri-${uri.id}`}
                    copied={copied}
                    failed={failed}
                    onCopy={copy}
                  />
                </>
              }
            >
              <span className="frow__value">{uri.uri}</span>
            </FieldRow>
          );
        })}
      </section>
    </>
  );
}
