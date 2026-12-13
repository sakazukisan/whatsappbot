// puzzle competition: 3 tries a day, first solver gets 3 points, later solvers 1
export const weekOf = (date, back = 0) => {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7 - back * 7)
  return d.toISOString().slice(0, 10)
}

const clean = move => move
  .replace(/[+#!?x=]/g, '')
  .replace(/^[o0]-[o0](-[o0])?$/i, m => m.toUpperCase().replaceAll('0', 'O'))
  .replace(/^[nrqk]/, c => c.toUpperCase()) // "b" stays: it can mean the b-pawn
  .replace(/[nrqb]$/, c => c.toUpperCase())

export function submit(g, user, guess, solution, date) {
  if (g.game?.date !== date) g.game = { date, solved: [], tries: {} }
  const { solved, tries } = g.game
  if (solved.includes(user)) return 'you have already solved today’s puzzle.'
  if ((tries[user] || 0) >= 3) return 'you have exhausted your attempts for today.'
  tries[user] = (tries[user] || 0) + 1
  if (clean(guess) !== clean(solution.split(' ')[0])) return `I fear that is incorrect. Attempts remaining: ${3 - tries[user]}.`
  const points = solved.length ? 1 : 3
  solved.push(user)
  const week = ((g.scores ??= {})[weekOf(date)] ??= {})
  week[user] = (week[user] || 0) + points
  return `splendidly correct! +${points}`
}

export const top = (g, week) => Object.entries(g.scores?.[week] || {}).sort((a, b) => b[1] - a[1]).slice(0, 10)
