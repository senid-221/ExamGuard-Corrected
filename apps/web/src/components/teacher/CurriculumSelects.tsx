import {
  CLASS_LEVELS,
  getAllSubjects,
  getSubjectGroupsForClass
} from '../../teacher/curriculum';

export function ClassLevelSelect({
  value,
  onChange,
  id,
  ariaLabel = 'Class level'
}: {
  value: string;
  onChange: (next: string) => void;
  id?: string;
  ariaLabel?: string;
}) {
  const isCustom = Boolean(value) && !(CLASS_LEVELS as readonly string[]).includes(value);
  return (
    <select
      id={id}
      className="tg-select"
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <optgroup label="O-Level">
        <option value="S1">S1</option>
        <option value="S2">S2</option>
        <option value="S3">S3</option>
      </optgroup>
      <optgroup label="A-Level">
        <option value="S4">S4</option>
        <option value="S5">S5</option>
        <option value="S6">S6</option>
      </optgroup>
      {isCustom && <option value={value}>{value}</option>}
    </select>
  );
}

export function SubjectSelect({
  value,
  classLevel,
  onChange,
  id,
  allowEmpty = false,
  emptyLabel = 'Select subject',
  ariaLabel = 'Subject'
}: {
  value: string;
  classLevel: string;
  onChange: (next: string) => void;
  id?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  ariaLabel?: string;
}) {
  const groups = classLevel ? getSubjectGroupsForClass(classLevel) : null;
  const knownSubjects = groups
    ? groups.flatMap((g) => [...g.subjects])
    : getAllSubjects();
  const hasCustom = Boolean(value) && !knownSubjects.includes(value);

  return (
    <select
      id={id}
      className="tg-select"
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {hasCustom && <option value={value}>{value}</option>}
      {groups ? (
        groups.map((group) => (
          <optgroup key={group.group} label={group.group}>
            {group.subjects.map((subj) => (
              <option key={subj} value={subj}>
                {subj}
              </option>
            ))}
          </optgroup>
        ))
      ) : (
        knownSubjects.map((subj) => (
          <option key={subj} value={subj}>
            {subj}
          </option>
        ))
      )}
    </select>
  );
}
