import {
  type LocalScopeRoles,
  defaultScopeRoles,
} from "@opensesame/app-core/lib/local-application-policy.js";
import {
  type LocalApplications,
  configureLocalApplication,
  readLocalApplications,
} from "@opensesame/app-core/lib/local-applications.js";
import {
  type LocalDirectory,
  LocalDirectoryError,
} from "@opensesame/app-core/lib/local-directory.js";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { FormCommit } from "../../components/FormCommit.js";
import { ApplicationSetupCard } from "./ApplicationSetupCard.js";
import {
  PlainRegistrationFields,
  ScopeRolesField,
} from "./LocalApplicationFields.js";
import { RegistrationActions } from "./RegistrationActions.js";
import { RegistrationExtras } from "./RegistrationExtras.js";
import { useRegistrationDraft } from "./registration-draft.js";

type Props = {
  tomb: string;
  applicationId: string;
  directory: LocalDirectory;
  disabled: boolean;
};

export function LocalApplicationSettings(props: Props) {
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary ref={summary}>Application registration</summary>
      {open ? (
        <RegistrationEditor
          {...props}
          onRemoved={() => {
            if (document.activeElement === document.body)
              summary.current?.focus();
          }}
        />
      ) : null}
    </details>
  );
}

function useRegistration(tomb: string, applicationId: string) {
  const [state, setState] = useState<LocalApplications | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const focusSource = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy || !focusSource.current) return;
    const previous = focusSource.current;
    focusSource.current = null;
    if (previous.isConnected && document.activeElement === document.body)
      previous.focus();
  }, [busy]);
  const generation = useRef(0);
  // `quiet` keeps what is on screen until the fresh read lands (after a
  // write this screen did not make itself, such as a recipe import).
  const reload = useCallback(
    (quiet = false) => {
      const request = ++generation.current;
      if (!quiet) setState(null);
      void readLocalApplications(tomb).then(
        (next) => {
          if (request === generation.current) {
            setState(next);
            setError("");
          }
        },
        () => {
          if (request === generation.current)
            setError(
              "Could not read application registration. Unlock the vault and reload.",
            );
        },
      );
    },
    [tomb],
  );
  useEffect(() => {
    reload();
    return () => {
      generation.current++;
    };
  }, [reload]);
  async function save(
    organizationId: string,
    redirects: string,
    scopes: string,
    scopeRoles: LocalScopeRoles[],
    remove = false,
  ) {
    if (!state || busy) return false;
    if (document.activeElement instanceof HTMLElement)
      focusSource.current = document.activeElement;
    setBusy(true);
    setError("");
    try {
      const next = await configureLocalApplication(
        tomb,
        state.revision,
        applicationId,
        remove
          ? null
          : {
              applicationId,
              organizationId,
              redirectUris: redirects
                .split("\n")
                .map((uri) => uri.trim())
                .filter(Boolean),
              scopes: scopes.trim().split(/\s+/).filter(Boolean),
              scopeRoles,
            },
      );
      setState(next);
      return true;
    } catch (failure) {
      setError(
        failure instanceof LocalDirectoryError
          ? failure.message
          : "Could not save registration. Check vault storage and retry; your draft is retained.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    state,
    error,
    busy,
    save,
    reload,
  };
}

function RegistrationEditor({
  tomb,
  applicationId,
  directory,
  disabled,
  onRemoved,
}: Props & { onRemoved: () => void }) {
  const model = useRegistration(tomb, applicationId);
  const registration = model.state?.applications.find(
    (app) => app.applicationId === applicationId,
  );
  const [removing, setRemoving] = useState(false);
  // Held here so a reload, which remounts the form, keeps it open.
  const [technical, setTechnical] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  return (
    <div aria-busy={model.busy}>
      {model.state ? (
        <output>
          {registration
            ? "Registered locally. Access still requires authorization."
            : "Not registered for local application access."}
        </output>
      ) : null}
      <FailureNotice
        id={`identity:local-application:${applicationId}`}
        title="Application"
        message={model.error}
      />
      {!model.state && !model.error ? (
        <output>Loading registration…</output>
      ) : null}
      {model.state ? (
        <RegistrationForm
          model={model}
          applicationId={applicationId}
          directory={directory}
          disabled={disabled}
          technical={technical}
          onTechnical={setTechnical}
        />
      ) : null}
      <RegistrationActions
        busy={model.busy}
        registered={Boolean(registration)}
        removing={removing}
        removeButton={removeButton}
        onReload={() => model.reload()}
        onRemove={() => {
          if (!removing) {
            setRemoving(true);
            return;
          }
          void model.save("", "", "", [], true).then((saved) => {
            if (saved) {
              setRemoving(false);
              onRemoved();
            }
          });
        }}
        onKeep={() => {
          setRemoving(false);
          removeButton.current?.focus();
        }}
      />
      <ApplicationSetupCard registration={registration} />
      <RegistrationExtras
        applicationId={applicationId}
        tomb={tomb}
        registration={registration}
        revision={model.state?.revision}
        onApplied={() => model.reload(true)}
      />
    </div>
  );
}

/** The enabled organizations this person owns: where an application may live. */
function ownedOrganizations(directory: LocalDirectory) {
  return directory.entries.filter(
    (entry) =>
      entry.kind === "organization" &&
      entry.enabled &&
      directory.memberships.some(
        (row) => row.organizationId === entry.id && row.role === "owner",
      ),
  );
}

function RegistrationForm({
  model,
  applicationId,
  directory,
  disabled,
  technical,
  onTechnical,
}: {
  model: ReturnType<typeof useRegistration>;
  applicationId: string;
  directory: LocalDirectory;
  disabled: boolean;
  technical: boolean;
  onTechnical: (open: boolean) => void;
}) {
  const id = useId();
  const saved = model.state?.applications.find(
    (app) => app.applicationId === applicationId,
  );
  const [draft, setDraft] = useRegistrationDraft(saved);
  const { organizationId, redirects, scopes, scopeRoles } = draft;
  const organizations = ownedOrganizations(directory);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const policy = defaultScopeRoles(
          scopes.trim().split(/\s+/).filter(Boolean),
        ).map(
          (fallback) =>
            scopeRoles.find((row) => row.scope === fallback.scope) ?? fallback,
        );
        void model.save(organizationId, redirects, scopes, policy);
      }}
    >
      <fieldset disabled={disabled || model.busy}>
        <legend>Local application configuration</legend>
        <PlainRegistrationFields
          id={id}
          draft={draft}
          organizations={organizations}
          onChange={setDraft}
        />
        <details
          className="registration-technical"
          open={technical}
          onToggle={(event) => onTechnical(event.currentTarget.open)}
        >
          <summary>Technical settings (OpenID Connect)</summary>
          <div className="field">
            <label className="label" htmlFor={`${id}-redirects`}>
              Redirect URIs (one per line)
            </label>
            <textarea
              id={`${id}-redirects`}
              rows={3}
              maxLength={32768}
              title="Use exact HTTPS callbacks, or HTTP on loopback for development"
              spellCheck={false}
              value={redirects}
              onChange={(event) =>
                setDraft({ ...draft, redirects: event.target.value })
              }
            />
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-scopes`}>
              Allowed scopes (space separated)
            </label>
            <input
              id={`${id}-scopes`}
              maxLength={2079}
              spellCheck={false}
              value={scopes}
              onChange={(event) =>
                setDraft({ ...draft, scopes: event.target.value })
              }
            />
          </div>
          <ScopeRolesField
            applicationId={applicationId}
            scopes={scopes}
            value={scopeRoles}
            onChange={(scopeRoles) => setDraft({ ...draft, scopeRoles })}
          />
        </details>
        <FormCommit
          label="Save registration"
          disabled={!organizationId || !redirects.trim() || !scopes.trim()}
        />
      </fieldset>
    </form>
  );
}
