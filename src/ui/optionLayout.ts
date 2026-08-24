/**
 * Option filtering and layout heuristics shared by the form and the
 * quick-reply selector, so both variants lay out identically.
 */

/** Drop agent-supplied "Something else" style options (the form adds its own
 * free-text affordance). Returns undefined when nothing usable remains. */
export function filterOptions(options: string[] | undefined | null): string[] | undefined {
  if (!options || !Array.isArray(options)) return undefined
  const filtered = options.filter(opt => !/^something else[.]*$/i.test(opt))
  return filtered.length > 0 ? filtered : undefined
}

/**
 * Decide between the inline (wrapped row) and list (stacked, centered)
 * layouts, and whether list items should be left-aligned. `extraLabels` are
 * synthetic buttons rendered alongside the options (e.g. "Something else...")
 * that count toward the layout decision but not the alignment one.
 */
export function computeOptionLayout(
  options: string[],
  extraLabels: string[] = [],
): { listLayout: boolean; leftAlign: boolean } {
  const allLabels = [...options, ...extraLabels]
  const maxLen = Math.max(...allLabels.map(l => l.length))
  const totalChars = allLabels.reduce((sum, l) => sum + l.length, 0)
  const listLayout = maxLen > 25 || allLabels.length > 4 || totalChars > 50

  if (!listLayout) return { listLayout, leftAlign: false }

  // Left-align when at least two options carry numbering/lettering prefixes
  // (e.g. "1.", "1)", "[2]", "A.", "[b]")
  const numberPrefixCount = options.filter(opt =>
    /^\s*\d+\s*[.):-]\s*/.test(opt) || /^\s*\[\s*\d+\s*\]\s*/.test(opt)
  ).length

  const letterPrefixCount = options.filter(opt =>
    /^\s*[a-zA-Z]\s*[.):-]\s*/.test(opt) || /^\s*\[\s*[a-zA-Z]\s*\]\s*/.test(opt)
  ).length

  return { listLayout, leftAlign: numberPrefixCount >= 2 || letterPrefixCount >= 2 }
}
