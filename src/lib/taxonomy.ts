import raw from "@/config/org-taxonomy.json";

/**
 * The organisation's fixed vocabulary — region, business unit, sub business
 * unit, and the ATS status pair — read from src/config/org-taxonomy.json.
 *
 * Nothing here touches the database or Prisma, so client components import it
 * directly and render the dropdowns without a round trip. The file is the whole
 * configuration surface: swap it and every dropdown in the product changes.
 */

export interface TaxonomyOption {
  id: string;
  label: string;
}

export interface BusinessUnitOption extends TaxonomyOption {
  /** Regions this unit operates in. Omitted means every region. */
  regions?: string[];
  subUnits?: TaxonomyOption[];
}

export interface StatusOption extends TaxonomyOption {
  subStatuses?: TaxonomyOption[];
}

export interface OrgTaxonomy {
  version: number;
  regions: TaxonomyOption[];
  businessUnits: BusinessUnitOption[];
  statuses: StatusOption[];
}

const taxonomy = raw as unknown as OrgTaxonomy;

export const orgTaxonomy: OrgTaxonomy = {
  version: taxonomy.version ?? 1,
  regions: taxonomy.regions ?? [],
  businessUnits: taxonomy.businessUnits ?? [],
  statuses: taxonomy.statuses ?? []
};

/* -------------------------------------------------------------------------- */
/* The seven values carried by a pack and by each document in it              */
/* -------------------------------------------------------------------------- */

export const METADATA_KEYS = [
  "region",
  "businessUnit",
  "subBusinessUnit",
  "jobDataId",
  "atsId",
  "atsStatus",
  "atsSubStatus"
] as const;

export type MetadataKey = (typeof METADATA_KEYS)[number];

/**
 * A null means "not set" on a pack and "inherit from the pack" on a document,
 * which is the same absence read two ways — a document only ever overrides.
 */
export type Metadata = Record<MetadataKey, string | null>;

export const METADATA_LABELS: Record<MetadataKey, string> = {
  region: "Region",
  businessUnit: "Business unit",
  subBusinessUnit: "Sub business unit",
  jobDataId: "Job data ID",
  atsId: "ATS ID",
  atsStatus: "Status",
  atsSubStatus: "Sub status"
};

/** The two free-text identifiers that come from the ATS rather than a list. */
export const FREE_TEXT_KEYS: MetadataKey[] = ["jobDataId", "atsId"];

export const EMPTY_METADATA: Metadata = {
  region: null,
  businessUnit: null,
  subBusinessUnit: null,
  jobDataId: null,
  atsId: null,
  atsStatus: null,
  atsSubStatus: null
};

/* -------------------------------------------------------------------------- */
/* Options — each list narrowed by the choice above it                        */
/* -------------------------------------------------------------------------- */

export function regionOptions(): TaxonomyOption[] {
  return orgTaxonomy.regions;
}

/**
 * Business units available in a region. A unit with no `regions` list runs
 * everywhere, and an unknown region falls back to the full list rather than an
 * empty dropdown — a stale id must never make the form unusable.
 */
export function businessUnitOptions(regionId?: string | null): BusinessUnitOption[] {
  if (!regionId) return orgTaxonomy.businessUnits;
  if (!orgTaxonomy.regions.some((region) => region.id === regionId)) {
    return orgTaxonomy.businessUnits;
  }
  return orgTaxonomy.businessUnits.filter(
    (unit) => !unit.regions?.length || unit.regions.includes(regionId)
  );
}

export function subBusinessUnitOptions(businessUnitId?: string | null): TaxonomyOption[] {
  if (!businessUnitId) return [];
  return findBusinessUnit(businessUnitId)?.subUnits ?? [];
}

export function statusOptions(): StatusOption[] {
  return orgTaxonomy.statuses;
}

export function subStatusOptions(statusId?: string | null): TaxonomyOption[] {
  if (!statusId) return [];
  return findStatus(statusId)?.subStatuses ?? [];
}

export function findRegion(id?: string | null) {
  return orgTaxonomy.regions.find((region) => region.id === id);
}

export function findBusinessUnit(id?: string | null) {
  return orgTaxonomy.businessUnits.find((unit) => unit.id === id);
}

export function findSubBusinessUnit(businessUnitId?: string | null, id?: string | null) {
  return findBusinessUnit(businessUnitId)?.subUnits?.find((unit) => unit.id === id);
}

export function findStatus(id?: string | null) {
  return orgTaxonomy.statuses.find((status) => status.id === id);
}

export function findSubStatus(statusId?: string | null, id?: string | null) {
  return findStatus(statusId)?.subStatuses?.find((sub) => sub.id === id);
}

/* -------------------------------------------------------------------------- */
/* Reading and writing                                                        */
/* -------------------------------------------------------------------------- */

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Pulls the seven values off anything shaped like a pack or a document —
 * a Prisma row, a request body, a form's state — without caring which.
 */
export function readMetadata(source: Partial<Record<MetadataKey, unknown>> | null): Metadata {
  if (!source) return { ...EMPTY_METADATA };
  const result = { ...EMPTY_METADATA };
  METADATA_KEYS.forEach((key) => {
    result[key] = text(source[key]);
  });
  return result;
}

export interface NormalizeResult {
  metadata: Metadata;
  /** Values dropped because they are not in the taxonomy or break the cascade. */
  dropped: MetadataKey[];
}

export interface NormalizeOptions {
  /**
   * The pack's values, when normalising a document's overrides. A document that
   * overrides only its sub business unit still has to be checked against the
   * unit it inherits, or every partial override would look invalid.
   */
  inherited?: Metadata | null;
}

/**
 * Checks a draft against the taxonomy and drops anything that does not hold up:
 * an id that no longer exists, a business unit outside its region, a sub unit
 * belonging to a different unit, a sub status belonging to a different status.
 *
 * Dropping rather than rejecting is deliberate. These values are classification,
 * not consent — a pack whose business unit was retired from the JSON should lose
 * that one field on the next save, not refuse to save at all.
 */
export function normalizeMetadata(
  input: Partial<Record<MetadataKey, unknown>> | null,
  options: NormalizeOptions = {}
): NormalizeResult {
  const draft = readMetadata(input);
  const inherited = options.inherited ?? EMPTY_METADATA;
  const metadata = { ...EMPTY_METADATA };
  const dropped: MetadataKey[] = [];

  metadata.jobDataId = draft.jobDataId;
  metadata.atsId = draft.atsId;

  if (draft.region) {
    if (findRegion(draft.region)) metadata.region = draft.region;
    else dropped.push("region");
  }

  const effectiveRegion = metadata.region ?? inherited.region;

  if (draft.businessUnit) {
    const unit = findBusinessUnit(draft.businessUnit);
    const inRegion =
      !effectiveRegion || !unit?.regions?.length || unit.regions.includes(effectiveRegion);
    if (unit && inRegion) metadata.businessUnit = unit.id;
    else dropped.push("businessUnit");
  }

  const effectiveUnit = metadata.businessUnit ?? inherited.businessUnit;

  if (draft.subBusinessUnit) {
    if (effectiveUnit && findSubBusinessUnit(effectiveUnit, draft.subBusinessUnit)) {
      metadata.subBusinessUnit = draft.subBusinessUnit;
    } else {
      dropped.push("subBusinessUnit");
    }
  }

  if (draft.atsStatus) {
    if (findStatus(draft.atsStatus)) metadata.atsStatus = draft.atsStatus;
    else dropped.push("atsStatus");
  }

  const effectiveStatus = metadata.atsStatus ?? inherited.atsStatus;

  if (draft.atsSubStatus) {
    if (effectiveStatus && findSubStatus(effectiveStatus, draft.atsSubStatus)) {
      metadata.atsSubStatus = draft.atsSubStatus;
    } else {
      dropped.push("atsSubStatus");
    }
  }

  return { metadata, dropped };
}

/**
 * What a document is actually classified as: its own value where it set one,
 * the pack's where it did not. Every consumer — the printed document, the
 * region rules, the badges on the pack page — reads through here, so inherited
 * and overridden values are indistinguishable downstream.
 */
export function effectiveMetadata(
  pack: Partial<Record<MetadataKey, unknown>> | null,
  document?: Partial<Record<MetadataKey, unknown>> | null
): Metadata {
  const packValues = readMetadata(pack);
  if (!document) return packValues;
  const documentValues = readMetadata(document);
  const result = { ...EMPTY_METADATA };
  METADATA_KEYS.forEach((key) => {
    result[key] = documentValues[key] ?? packValues[key];
  });
  return result;
}

/** True when the document sets its own value for this field. */
export function overriddenKeys(document: Partial<Record<MetadataKey, unknown>> | null): MetadataKey[] {
  const values = readMetadata(document);
  return METADATA_KEYS.filter((key) => values[key] !== null);
}

/* -------------------------------------------------------------------------- */
/* Display                                                                    */
/* -------------------------------------------------------------------------- */

/** The human label for one field, or null when nothing is set. */
export function metadataLabel(metadata: Metadata, key: MetadataKey): string | null {
  const value = metadata[key];
  if (!value) return null;
  switch (key) {
    case "region":
      return findRegion(value)?.label ?? value;
    case "businessUnit":
      return findBusinessUnit(value)?.label ?? value;
    case "subBusinessUnit":
      return findSubBusinessUnit(metadata.businessUnit, value)?.label ?? value;
    case "atsStatus":
      return findStatus(value)?.label ?? value;
    case "atsSubStatus":
      return findSubStatus(metadata.atsStatus, value)?.label ?? value;
    default:
      return value;
  }
}

export interface MetadataChip {
  key: MetadataKey;
  label: string;
  value: string;
}

/** The set fields, in reading order, ready to print as badges. */
export function describeMetadata(metadata: Metadata): MetadataChip[] {
  return METADATA_KEYS.flatMap((key) => {
    const value = metadataLabel(metadata, key);
    return value ? [{ key, label: METADATA_LABELS[key], value }] : [];
  });
}

/* -------------------------------------------------------------------------- */
/* Placeholders                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Placeholder names a document can use to print its own classification. The
 * bare name prints the label a person would recognise; the `_id` twin prints the
 * code the ATS knows it by, which is what an integration or a reference line
 * wants. Both are reserved across every pack: a `{{region}}` typed into a Word
 * file resolves from here and is never asked of the candidate.
 */
export const METADATA_PLACEHOLDERS: Record<string, { key: MetadataKey; kind: "label" | "id" }> = {
  region: { key: "region", kind: "label" },
  region_id: { key: "region", kind: "id" },
  business_unit: { key: "businessUnit", kind: "label" },
  business_unit_id: { key: "businessUnit", kind: "id" },
  sub_business_unit: { key: "subBusinessUnit", kind: "label" },
  sub_business_unit_id: { key: "subBusinessUnit", kind: "id" },
  status: { key: "atsStatus", kind: "label" },
  status_id: { key: "atsStatus", kind: "id" },
  sub_status: { key: "atsSubStatus", kind: "label" },
  sub_status_id: { key: "atsSubStatus", kind: "id" },
  job_data_id: { key: "jobDataId", kind: "id" },
  ats_id: { key: "atsId", kind: "id" }
};

export const METADATA_PLACEHOLDER_NAMES = Object.keys(METADATA_PLACEHOLDERS);

export function isMetadataPlaceholder(name: string): boolean {
  return Object.hasOwn(METADATA_PLACEHOLDERS, name);
}

/** Every reserved placeholder resolved against one document's classification. */
export function metadataPlaceholderValues(metadata: Metadata): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, source] of Object.entries(METADATA_PLACEHOLDERS)) {
    values[name] =
      (source.kind === "id" ? metadata[source.key] : metadataLabel(metadata, source.key)) ?? "";
  }
  return values;
}
