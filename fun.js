// Small, dependency-free helpers for the fun commands.
const pick = list => list[Math.floor(Math.random() * list.length)]

const BALL = ['Yes, indubitably.', 'Without the slightest doubt.', 'The omens are favourable.', 'You may stake your inheritance upon it.', 'Enquire of me later.', 'I cannot foretell that at present.',
  'I should not count upon it.', 'My informants say no.', 'Exceedingly doubtful.', 'By no means.', 'Your talents being what they are, no.', 'The very air about you says yes.']

export const flip = () => pick(['Heads', 'Tails'])
export const eightBall = () => pick(BALL)

export function dice(arg) {
  const m = String(arg || '').match(/^(\d{1,2})?d?(\d{1,4})?$/i)
  const count = Math.min(Number(m?.[1]) || 1, 10), sides = Math.max(Number(m?.[2]) || 6, 2)
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides))
  return `🎲 ${rolls.join(' + ')}${count > 1 ? ` = ${rolls.reduce((a, b) => a + b, 0)}` : ''} (d${sides})`
}

export function choose(text) {
  const options = String(text).split(/\s*(?:\||,|\bor\b)\s*/i).map(x => x.trim()).filter(Boolean)
  return options.length < 2 ? null : pick(options)
}

// Safe calculator: numbers, + - * / % ^, parentheses. No eval.
export function calc(input) {
  const tokens = String(input).replace(/×/g, '*').replace(/÷/g, '/').match(/\d+\.?\d*|\.\d+|[-+*/%^()]|\S/g) || []
  let i = 0
  const peek = () => tokens[i], next = () => tokens[i++]
  const fail = () => { throw new Error('bad expression') }
  function primary() {
    const t = next()
    if (t === '(') { const v = sum(); if (next() !== ')') fail(); return v }
    if (t === '-') return -power()
    if (t === '+') return power()
    if (t !== undefined && /^(\d|\.\d)/.test(t)) return Number(t)
    return fail()
  }
  function power() { const base = primary(); return peek() === '^' ? (next(), base ** power()) : base }
  function product() {
    let v = power()
    while (['*', '/', '%'].includes(peek())) {
      const op = next(), r = power()
      v = op === '*' ? v * r : op === '/' ? v / r : v % r
    }
    return v
  }
  function sum() {
    let v = product()
    while (['+', '-'].includes(peek())) { const op = next(), r = product(); v = op === '+' ? v + r : v - r }
    return v
  }
  if (!tokens.length || tokens.length > 200) fail()
  const result = sum()
  if (i !== tokens.length || !Number.isFinite(result)) fail()
  return Number(result.toPrecision(12))
}
