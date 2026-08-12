import type { InstanceOverrides, VariableProperties, VariableType } from "@/lib/types";

export interface EditorVariable {
  id: string;
  instanceId: string;
  name: string;
  label: string;
  type: VariableType;
  properties: VariableProperties;
  overrides: InstanceOverrides;
  aliasOfId: string | null;
  occurrences: number;
  sharedWith: { id: string; name: string }[];
  /** Conditional region this placeholder sits inside, if any. */
  block?: string;
  /** True when this variable is the flag behind a `{{#region}}`. */
  isBlockFlag?: boolean;
}
