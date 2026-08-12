/**
 * Rebuilds the stored preview definition of every docx template from its
 * original binary, so improvements to the parser (today: table column widths
 * carried into the preview as <colgroup>) reach templates that were uploaded
 * before the improvement existed.
 *
 * Safe to re-run: the binary in storage is always the source of truth — the
 * editor's save writes the regenerated .docx back before re-parsing — so this
 * only ever recomputes derived data. Variables and conditions are left alone;
 * the same binary yields the same placeholders and regions.
 *
 * Run with: npx tsx --env-file=.env scripts/refresh-previews.ts
 */
import { prisma } from "../src/lib/db";
import { getFile } from "../src/lib/storage";
import { buildDocxDefinition } from "../src/lib/docx";

async function main() {
  const templates = await prisma.documentTemplate.findMany({
    where: { fileType: "docx" },
    select: { id: true, name: true, version: true, storageKey: true, definition: true, updatedAt: true }
  });

  let updated = 0;
  let skipped = 0;
  let failed = 0;
  for (const template of templates) {
    try {
      const buffer = await getFile(template.storageKey);
      const definition = await buildDocxDefinition(buffer);

      // A parse that came back emptier than what is stored is a failed parse,
      // not an improvement — mammoth reports its errors as warnings and leaves
      // html blank. Never trade a working preview for a blank one.
      const previous = JSON.parse(template.definition || "{}") as {
        html?: string;
        tokens?: unknown[];
      };
      if ((previous.html?.length ?? 0) > 0 && definition.html.length === 0) {
        console.warn(
          `– ${template.name} v${template.version}: parse produced no HTML (${definition.warnings.join("; ")}) — left unchanged`
        );
        skipped += 1;
        continue;
      }
      if ((previous.tokens?.length ?? 0) > 0 && definition.tokens.length === 0) {
        console.warn(
          `– ${template.name} v${template.version}: parse lost every placeholder — left unchanged`
        );
        skipped += 1;
        continue;
      }

      // Guarded by the updatedAt we read: if an editor save lands in between,
      // its definition belongs to a newer binary and must not be overwritten
      // with one built from the file this run fetched.
      const result = await prisma.documentTemplate.updateMany({
        where: { id: template.id, updatedAt: template.updatedAt },
        data: { definition: JSON.stringify(definition) }
      });
      if (result.count === 0) {
        console.warn(`– ${template.name} v${template.version}: changed while running — left alone`);
        skipped += 1;
        continue;
      }
      const colgroups = (definition.html.match(/<colgroup>/g) ?? []).length;
      console.log(`✔ ${template.name} v${template.version} — ${colgroups} table grid(s) restored`);
      updated += 1;
    } catch (error) {
      console.error(`✘ ${template.name} v${template.version}: ${(error as Error).message}`);
      failed += 1;
    }
  }
  console.log(`\n${updated} refreshed, ${skipped} skipped, ${failed} failed.`);
}

void main().finally(() => prisma.$disconnect());
