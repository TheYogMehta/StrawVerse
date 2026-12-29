import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * M3 + Liqui Design Select wrapper preserving StrawVerse's Dropdown API.
 */
export default function Dropdown({
  label,
  value,
  options = [],
  onChange,
  multiple = false,
  placeholder,
  className = "",
  triggerClassName = "",
  menuClassName = "",
  itemClassName = "",
  minWidth,
}) {
  const emptyOption = options.find((opt) => opt.value === "");
  const selectableOptions = multiple
    ? options.filter((opt) => opt.value !== "")
    : options;

  const multiValues = multiple
    ? (Array.isArray(value)
        ? value
        : value
          ? String(value)
              .split(",")
              .map((v) => v.trim())
          : []
      ).filter(Boolean)
    : [];

  const selectedOption = multiple
    ? null
    : options.find((opt) => opt.value === value);

  let displayText;
  if (multiple) {
    if (multiValues.length === 0) {
      displayText = placeholder || emptyOption?.label || label || "All";
    } else {
      const selectedLabels = multiValues.map(
        (v) => selectableOptions.find((o) => o.value === v)?.label || v,
      );
      displayText =
        selectedLabels.length <= 2
          ? selectedLabels.join(", ")
          : `${selectedLabels[0]}, ${selectedLabels[1]} +${selectedLabels.length - 2}`;
    }
  } else {
    displayText =
      label && selectedOption
        ? `${label} ${selectedOption.label}`
        : selectedOption
          ? selectedOption.label
          : label ||
            (value !== undefined && value !== null ? String(value) : "");
  }

  return (
    <div
      className={cn("input-group inline-block", className)}
      style={{
        minWidth: minWidth ? `${minWidth}px` : undefined,
      }}
    >
      <Select
        multiple={multiple}
        value={multiple ? multiValues : (value ?? "")}
        onValueChange={(nextVal) => {
          if (nextVal !== undefined && onChange) {
            onChange(nextVal);
          }
        }}
      >
        <SelectTrigger
          className={cn("w-full justify-between gap-2", triggerClassName)}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
            {selectedOption?.icon && (
              <img
                src={selectedOption.icon}
                alt=""
                className="h-4 w-4 shrink-0 rounded-[3px] object-contain"
              />
            )}
            <SelectValue>{displayText}</SelectValue>
          </span>
        </SelectTrigger>

        <SelectContent className={cn("z-[9999]", menuClassName)}>
          {selectableOptions.map((opt) => (
            <SelectItem
              key={String(opt.value)}
              value={opt.value}
              className={cn(opt.className, itemClassName)}
            >
              <span className="flex items-center gap-2">
                {opt.icon && (
                  <img
                    src={opt.icon}
                    alt=""
                    className="h-4 w-4 shrink-0 rounded-[3px] object-contain"
                  />
                )}
                <span>{opt.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
