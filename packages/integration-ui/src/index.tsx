import type { ReactNode, Ref } from "react";

/** Hosts decide which providers they can configure. Retain catalog order. */
export function groupProviders<C extends string, P extends { category: C }>(
  providers: readonly P[],
  categories: ReadonlySet<C>,
  available: (provider: P) => boolean,
): Map<C, P[]> {
  const grouped = new Map<C, P[]>();
  for (const provider of providers) {
    if (!categories.has(provider.category) || !available(provider)) continue;
    const items = grouped.get(provider.category) ?? [];
    items.push(provider);
    grouped.set(provider.category, items);
  }
  return grouped;
}

export function IntegrationPanel({
  panelRef,
  children,
}: {
  panelRef?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section className="panel" data-testid="integrations-panel" ref={panelRef}>
      <div className="panel__head capspanel__head">
        <h2>Integrations</h2>
      </div>
      <div className="panel__body capspanel">{children}</div>
    </section>
  );
}

export function IntegrationGroup({
  id,
  title,
  headRef,
  mark,
  children,
}: {
  id: string;
  title: string;
  headRef?: Ref<HTMLDivElement>;
  mark?: ReactNode;
  children: ReactNode;
}) {
  const section = `integration-${id}`;
  return (
    <section
      className="conn-group capsection"
      id={section}
      aria-labelledby={`${section}-title`}
    >
      <div className="capsection__head" ref={headRef}>
        <h3 className="capsection__title" id={`${section}-title`}>
          {title}
        </h3>
        {mark}
      </div>
      {children}
    </section>
  );
}

export function ProviderGrid<T>({
  category,
  label,
  items,
  render,
}: {
  category: string;
  label: string;
  items: readonly T[];
  render: (item: T) => ReactNode;
}) {
  if (!items.length) return null;
  return (
    <ul className="conn-grid" id={category} aria-label={label}>
      {items.map(render)}
    </ul>
  );
}

export function ProviderTile({
  enabled,
  backupChoice,
  children,
}: {
  enabled?: boolean;
  backupChoice?: string | boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={`conn-tile${enabled ? " is-on" : ""}`}
      data-backup-choice={backupChoice}
    >
      <div className="conn-tile__row">{children}</div>
    </li>
  );
}
