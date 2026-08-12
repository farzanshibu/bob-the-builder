/**
 * The running head and foot of a Word document.
 *
 * Word keeps these in their own parts, so a converter pointed at the body never
 * sees them — which is why a letterhead used to survive perfectly in the printed
 * file and vanish from the screen. They are rendered above and below the page,
 * outside the editable area, because they repeat on every printed page and are
 * not part of the body's flow: typing into them here would mean typing into
 * something that appears three times.
 *
 * Read-only is a statement, not a limitation. Editing a header belongs in Word,
 * where the person can see which of the three — first, even, odd — they are
 * changing.
 */
export default function RunningMatter({
  html,
  where
}: {
  html?: string;
  where: "header" | "footer";
}) {
  if (!html?.trim()) return null;
  return (
    <div
      aria-hidden
      className={`doc-running doc-running--${where}`}
      // Straight from the .docx, converted the same way the body is.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
