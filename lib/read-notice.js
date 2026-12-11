/**
 * Result-level completion marker for the `read` tool.
 *
 * The tool's own footer already implies incompleteness ("Use offset=N to
 * continue"), but it rides at the end of a wall of file text where it reads as
 * housekeeping. This adds one sentence *inside* the same envelope, so the
 * incomplete fact arrives with the result instead of only in the system prompt.
 *
 * Every shape is matched literally: a footer reworded upstream, an envelope
 * that is not the read envelope, or a tool that is not `read` all leave the
 * result untouched. The marker text is also the idempotence key.
 */

/** Prefix of the appended sentence; presence of it means the notice is already there. */
export const INCOMPLETE_MARK = '[This read is incomplete:'

/** The read tool's model-facing envelope; captured group 1 is the body before the footer. */
const READ_ENVELOPE = /^<path>[^\n]*<\/path>\n<type>file<\/type>\n<content>\n([\s\S]*)\n<\/content>$/u

/** A line window that stopped before the end of the file. */
const SHOWING = /\(Showing lines (\d+)-(\d+) of (\d+)\. Use offset=\d+ to continue\.\)$/u

/** A window cut short by the byte cap, whose remaining line count is unknown. */
const CAPPED = /\(Output capped\. Showing lines \d+-\d+\. Use offset=\d+ to continue\.\)$/u

/**
 * The sentence one truncated body earns.
 * @param body - the read envelope's body, footer last.
 * @returns the notice text, or undefined when this read reached the end of the file.
 */
export function completionNotice(body) {
  const tail = body.trimEnd()
  const showing = SHOWING.exec(tail)
  if (showing !== null) {
    const returned = Number(showing[2]) - Number(showing[1]) + 1
    const total = Number(showing[3])
    const missing = total - returned
    if (missing > 0) return `${INCOMPLETE_MARK} ${missing} of ${total} lines were not returned.]`
  }
  if (CAPPED.test(tail)) return `${INCOMPLETE_MARK} output was capped before the end of the file.]`
  return undefined
}

/**
 * Add the notice to one read envelope.
 * @param text - the tool result's single text block.
 * @returns the annotated text, or undefined when nothing should change.
 */
export function withIncompleteNotice(text) {
  const match = READ_ENVELOPE.exec(text)
  if (match === null) return undefined
  const body = match[1]
  if (body.includes(INCOMPLETE_MARK)) return undefined
  const notice = completionNotice(body)
  if (notice === undefined) return undefined
  // The envelope already matched, so the suffix is exactly one closing tag.
  return text.replace(/\n<\/content>$/u, `\n\n${notice}\n</content>`)
}

/**
 * Rewrite one post-execute decision when it reports an incomplete `read`.
 *
 * The single-block check mirrors the read tool's own presenter: a second block
 * would push the result onto the generic card, so the notice goes inside the
 * envelope instead of beside it.
 * @param exec - the finished call.
 * @param result - its normalized result.
 * @param decision - the decision returned by the downstream chain.
 * @returns a decision with the annotated content, or the input decision unchanged.
 */
export function annotateReadResult(exec, result, decision) {
  if (exec?.name !== 'read' || result?.isError === true) return decision
  if (decision?.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
  const content = decision.content ?? result.content
  if (!Array.isArray(content) || content.length !== 1) return decision
  const block = content[0]
  if (block?.type !== 'text' || typeof block.text !== 'string') return decision
  const text = withIncompleteNotice(block.text)
  if (text === undefined) return decision
  return { ...decision, content: [{ ...block, text }] }
}
