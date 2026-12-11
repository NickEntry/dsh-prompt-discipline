/**
 * Prompt text owned by this plugin: the exact built-in guidance it replaces,
 * the replacement, and the exploration-discipline section it adds.
 *
 * The built-in strings are copied verbatim from the packages that register
 * them, because they are the match key: an upstream that rewords its guidance
 * silently stops matching, and this plugin leaves the new wording alone instead
 * of overwriting it with an older opinion.
 */

/** Built-in guidance this plugin replaces, keyed by prompt section name. */
export const BUILTIN = {
  'tool:read':
    'Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. '
    + 'Use offset and limit to read a line range or continue a large file.',
  'tool:grep':
    'Use the grep tool — not shell grep or rg — to search file contents. '
    + 'Use read on a matched file when you need surrounding context.',
  'tool:edit':
    'Read a file before editing it unless you just created or edited it in this session.',
  'tool:lsp':
    'Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires '
    + 'precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the '
    + 'cursor; an off-symbol position may return no results. findReferences always includes the declaration.',
}

/**
 * Replacement guidance, keyed by prompt section name.
 *
 * Each entry keeps the built-in prohibition (shell `cat`, `grep`, `find`) and
 * replaces the sampling habit with a locate-then-read habit.
 */
export const REPLACEMENT = {
  'tool:read':
    'Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. '
    + 'Locate the region before opening a file you have not read in this session: grep for the symbol or glob for the '
    + 'path, then read the whole region a change depends on in one call. A footer reading `Use offset=N to continue` '
    + 'means the file is not fully read; read the rest before reasoning from it.',
  'tool:grep':
    'Use the grep tool — not shell grep or rg — to search file contents. '
    + 'Build the reference set before changing a definition: search its name across the repository, collect the '
    + 'declaration, callers, implementations, tests, configuration, and type declarations, and read those hits '
    + 'together. The first match is an entry point, not the answer.',
  'tool:edit':
    'Read the exact region you are about to edit, and every place that depends on it, before editing. '
    + 'A file read only in part is not a read file.',
  'tool:lsp':
    'Use lsp when a change touches a symbol: goToDefinition and findReferences give the exact set of places the change '
    + 'must cover, and a text search cannot. Use grep for text that is not a symbol. Positions are one-based line and '
    + 'character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes '
    + 'the declaration.',
}

/** Section name of the discipline the plugin adds. */
export const DISCIPLINE_SECTION = 'prompt-discipline:exploration'

/** Placement of that section: after the persona prefix and the plan policy, before every tool rule. */
export const DISCIPLINE_ORDER = 400

/** Default text of the added section. */
export const DISCIPLINE_TEXT = `## Exploration discipline

Your first read decides where to look; it is not a sample of the file. Before opening a file you have not read in this session, locate the region: grep for the symbol, glob for the path, or read a slice whose extent you chose. Read the region a change depends on in one call.

Send independent calls in one message. A read, a search, and a second read that do not depend on each other's results run concurrently when they share one assistant message; sent one per message they cost a reasoning pass each. Decide the batch before sending the first call.

Collect the reference set before changing a definition: declaration, callers, implementations, tests, configuration, and type declarations. Read them together, then edit. A change made against the first match is a change against an incomplete picture.

An incomplete result is not evidence. A footer reading \`Use offset=N to continue\` means the file continues past what you hold; \`[... tool result middle pruned ...]\` means the middle was removed. Read the missing range before reasoning from that result.

Name the evidence in a conclusion: the files read, the line ranges, and the observation behind each claim. Mark what you did not check as unverified.

Keep a todo_write list for work spanning several steps and update it as items land, so progress survives compaction.`
