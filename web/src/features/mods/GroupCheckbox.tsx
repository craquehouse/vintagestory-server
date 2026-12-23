import { useEffect, useRef } from 'react';

/** A group's checkbox: checks or clears the group, mixed when partly checked. */
export function GroupCheckbox({
  id,
  label,
  checkedCount,
  total,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checkedCount: number;
  total: number;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const isMixed = checkedCount > 0 && checkedCount < total;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = isMixed;
  }, [isMixed]);
  return (
    <input
      ref={ref}
      id={id}
      type="checkbox"
      className="mt-0.5 h-4 w-4 shrink-0"
      aria-label={label}
      checked={total > 0 && checkedCount === total}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}
