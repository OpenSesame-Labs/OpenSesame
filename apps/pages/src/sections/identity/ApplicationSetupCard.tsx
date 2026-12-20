import { previewSyntheticClaims } from "@opensesame/app-core/lib/configuration/claim-preview.js";
import type { LocalApplicationRegistration } from "@opensesame/app-core/lib/local-applications.js";
import { useState } from "react";
import { FormCommit } from "../../components/FormCommit.js";
import { IconLogin } from "../../components/Icons.js";
import { PLAIN_SCOPES } from "./PlainRegistrationFields.js";

function plainScopes(scopes: readonly string[]): string {
  return scopes
    .map(
      (scope) =>
        PLAIN_SCOPES.find((plain) => plain.scope === scope)?.title ?? scope,
    )
    .join(", ");
}

export function ApplicationSetupCard(props: {
  registration: LocalApplicationRegistration | undefined;
}) {
  const [test, setTest] = useState("");
  const registration = props.registration;
  const preview = previewSyntheticClaims({
    pairwiseSub: "synthetic-sub",
    scopes: registration?.scopes ?? ["openid"],
    persona: {
      name: "Ada",
      email: "ada@example.test",
      emailVerified: true,
      emailAuthoritative: true,
      orgId: registration?.organizationId,
      groups: ["operators"],
    },
    mappingOrgId: registration?.organizationId,
  });
  const callback = registration?.redirectUris[0];

  function testSignIn() {
    if (!callback || !registration?.redirectUris.includes(callback)) {
      setTest("No registered callback to test.");
      return;
    }
    window.open(callback, "_blank", "noopener,noreferrer");
    setTest(
      "Opened the registered callback. That checks connectivity, not authorization to use the app.",
    );
  }

  return (
    <section className="panel">
      <div className="panel__head">
        <div>
          <h3>Setup and test</h3>
        </div>
      </div>
      <div className="panel__body">
        <dl>
          <dt>Returns to</dt>
          <dd>{registration?.redirectUris.join(", ") || "None registered."}</dd>
          <dt>Can see</dt>
          <dd>{plainScopes(registration?.scopes ?? ["openid"])}</dd>
        </dl>
        <FormCommit
          label="Test sign-in"
          icon={<IconLogin size={18} />}
          disabled={!callback}
          onClick={testSignIn}
        />
        {test ? <p className="hint">{test}</p> : null}
        <details>
          <summary>Technical details</summary>
          <dl>
            <dt>Authority</dt>
            <dd>client_local application registration</dd>
            <dt>Scopes</dt>
            <dd>{registration?.scopes.join(" ") || "openid"}</dd>
          </dl>
          <h4>Claim preview (unsigned, synthetic)</h4>
          <pre className="cfg-pre">
            {JSON.stringify(
              {
                sub: preview.sub,
                name: preview.name,
                email: preview.email,
                omitted: preview.omitted,
              },
              null,
              2,
            )}
          </pre>
        </details>
      </div>
    </section>
  );
}
