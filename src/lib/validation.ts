import type { FieldModel } from "./types";
import { acceptHint, fileMatchesAccept, maxBytesFor, parseAttachments } from "./attachments";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Returns an error string to show under the field, or null when the value is fine. */
export function validateField(field: FieldModel, value: string): string | null {
  const trimmed = (value ?? "").trim();
  const props = field.properties;

  // An upload answers with a list, not a sentence, so none of the text rules
  // below apply to it.
  if (field.type === "FILE") {
    const files = parseAttachments(value);
    if (field.required && !files.length) return `${field.label} is required.`;
    if (!files.length) return null;
    if (!props.multiple && files.length > 1) {
      return "Attach a single document here.";
    }
    const limit = maxBytesFor(props);
    const tooBig = files.find((file) => file.size > limit);
    if (tooBig) {
      return `${tooBig.name} is over the ${Math.round(limit / 1024 / 1024)} MB limit.`;
    }
    const wrongType = files.find((file) => !fileMatchesAccept(props.accept, file));
    if (wrongType) {
      return `${wrongType.name} is not a ${acceptHint(props.accept)} file.`;
    }
    return null;
  }

  if (field.required && !trimmed) {
    return `${field.label} is required.`;
  }
  if (!trimmed) return null;

  switch (field.type) {
    case "EMAIL":
      if (!EMAIL_RE.test(trimmed)) return "Enter an email address like name@company.com.";
      break;
    case "NUMBER": {
      const num = Number(trimmed);
      if (Number.isNaN(num)) return "Enter a number.";
      if (props.min !== undefined && num < props.min) return `Enter ${props.min} or more.`;
      if (props.max !== undefined && num > props.max) return `Enter ${props.max} or less.`;
      break;
    }
    case "DATE":
      if (Number.isNaN(Date.parse(trimmed))) return "Enter a date in YYYY-MM-DD format.";
      break;
    case "DROPDOWN":
      if (props.options?.length && !props.options.includes(trimmed)) {
        return "Choose one of the listed options.";
      }
      break;
    case "IMAGE":
    case "SIGNATURE":
      if (!trimmed.startsWith("data:image/")) return "Upload or draw an image first.";
      break;
    default:
      break;
  }

  if (props.minLength && trimmed.length < props.minLength) {
    return `Use at least ${props.minLength} characters.`;
  }
  if (props.maxLength && trimmed.length > props.maxLength) {
    return `Use at most ${props.maxLength} characters.`;
  }
  if (props.regex) {
    try {
      if (!new RegExp(props.regex).test(trimmed)) {
        return props.tooltip ? `${props.tooltip}` : "This value does not match the expected format.";
      }
    } catch {
      // A broken pattern on the template should never block a candidate.
    }
  }
  return null;
}

export function validateAll(fields: FieldModel[], values: Record<string, string>) {
  const errors: Record<string, string> = {};
  fields
    .filter((field) => !field.hidden && !field.readOnly)
    .forEach((field) => {
      const error = validateField(field, values[field.name] ?? field.value);
      if (error) errors[field.name] = error;
    });
  return errors;
}

export function completion(fields: FieldModel[], values: Record<string, string>) {
  const visible = fields.filter((field) => !field.hidden);
  if (!visible.length) return { done: 0, total: 0, percent: 100 };
  const done = visible.filter((field) => ((values[field.name] ?? field.value) || "").trim()).length;
  return { done, total: visible.length, percent: Math.round((done / visible.length) * 100) };
}
