// Parses clip ranges typed by users, e.g. "0:30-0:40", "30 to 45", "from 1:05", "at 90".
const T = String.raw`(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*(?:s|sec|secs|seconds)?`
const RANGE = new RegExp(String.raw`(?:\bfrom\s+)?(?<![\d:.])${T}\s*(?:-|–|—|to|until)\s*${T}(?![\d:])`, 'i')
const START = new RegExp(String.raw`\b(?:at|from|start(?:ing)?(?:\s+at)?)\s+${T}(?![\d:])`, 'i')
const ONLY = new RegExp(String.raw`^\s*${T}\s*$`, 'i')

export const seconds = t => t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)

// Returns { start, length, query } or { error }. query is the text left once the time part is removed.
// length defaults to maxLength and is never longer than it.
export function parseClip(input = '', maxLength) {
  const text = String(input).trim()
  let m = text.match(RANGE), start = 0, end
  let query = text
  if (m) {
    start = seconds(m[1]); end = seconds(m[2])
    if (end <= start) return { error: 'The clip end must be after its start, e.g. 0:30-0:40.' }
    query = text.replace(m[0], ' ')
  } else if ((m = text.match(START))) {
    start = seconds(m[1]); query = text.replace(m[0], ' ')
  } else if ((m = text.match(ONLY))) {
    start = seconds(m[1]); query = ''
  }
  const length = Math.min(end === undefined ? maxLength : end - start, maxLength)
  return { start, length, query: query.replace(/\s+/g, ' ').trim() }
}
