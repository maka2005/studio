import { useId, type ReactNode } from 'react';

export function ServiceCategoryAccordion({ groups, expanded, onToggle, label }: {
  groups: { label: string; count: number; content: ReactNode }[];
  expanded: string | null;
  onToggle: (label: string) => void;
  label: string;
}) {
  const id = useId();
  return <div className="service-category-accordion" role="group" aria-label={label}>
    {groups.map((group, index) => {
      const open = expanded === group.label;
      const panelId = `${id}-panel-${index}`;
      return <section className={`service-category-item${open ? ' is-open' : ''}`} key={group.label}>
        <h3 className="service-category-heading">
          <button type="button" className="service-category-trigger" aria-expanded={open} aria-controls={panelId} onClick={() => onToggle(group.label)}>
            <span className="service-category-title">{group.label}</span>
            <span className="service-category-count">{group.count}</span>
            <span className="service-category-chevron" aria-hidden="true" />
          </button>
        </h3>
        <div className={`service-category-panel${open ? ' is-visible' : ''}`} id={panelId} aria-hidden={!open} inert={!open}>{group.content}</div>
      </section>;
    })}
  </div>;
}
