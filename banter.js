const pick = choices => choices[Math.floor(Math.random() * choices.length)]

const GENERAL = [
  '{u}, a fully grown adult, I might add.', '{u} rose this morning and elected to be mediocre.', 'Poor {u} fancied himself a chef. The kitchen is ablaze.', 'Who permitted {u} near the stove?', '{u}, that is the conduct of a mere stage extra.', 'My dear {u}… oh, {u}… the disappointment.', '{u}, the prize for the most foolish remark of the day is yours.', 'The world: silent. {u}: prattling without end.', '{u}, do take the air. Then return.', 'A sorry want of skill, {u}.', '{u} is the very reason instructions are illustrated.', 'Heavens, {u}, what calamity has befallen your side?', '{u}, your confidence is wholly without a receipt.', '{u} struts as the hero of the novel, yet appears only in a footnote.', 'Surely {u} cannot be in earnest.', '{u}, burn that letter before your descendants read it.', '{u} proceeds with all the haste of a weary cart-horse.'
]

const LOSS = {
  checkmate: ['{u}, your king has reported his bodyguard missing after {n} moves.', '{u} anticipated that checkmate as punctually as a delayed stagecoach.', '{u}, even your pawns are seeking new employment.', '{n} moves of careful scheming, {u}, and that was the scheme?', 'Checkmate. {u} has been folded like fresh linen.', '{u}, your king regards you as if to say, “This is your doing.”', 'Gather your effects, {u}. And you a grown adult.'],
  timeout: ['{u} was yet deliberating when the clock abandoned all hope.', '{u}, this is chess, not a doctoral dissertation. Move!', '{u} was vanquished by the most formidable foe of all: the clock.', '{u} ponders… and ponders still…', '{u} stepped out for tea in the middle of the game?', '{u}, undone by a timepiece. Not even by a person.', 'The telegraph is not at fault, {u}. Your wits are.', '{u} tarried so long that the pieces retired to the country.'],
  resignation: ['{u} has quit the field in a most genteel huff.', '{u} surrendered so swiftly the pieces are yet bewildered.', '{u}, the white flag becomes you splendidly.', '{u} beheld a vision. Alas, it was one of defeat.', 'To retire with pieces yet upon the board, {u}? Extraordinary.', '{u} declared, “I can bear it no longer,” and swooned.', '{u} has departed the match in spirit.', '{u}, even your knight is ashamed.'],
  quick: ['{n} moves, {u}? The kettle had not yet boiled.', '{u} lost with such dispatch as to set a record.', 'That was no contest, {u}; it was a charitable donation.', '{u}, you might simply have posted the points to your opponent.', '{n} moves. {u}, and you a grown adult.'],
  queen: ['{u} gave away the queen like a trinket at a county fair.', '{u}: no queen, no cheer, no hope.', 'A solemn toast to the queen of {u}. She deserved better.', '{u} abandoned Her Majesty entirely.'],
  threw: ['{u} was winning. WAS.', '{u} let a victory slip away like a wet eel.', 'More pieces and less sense. Classic {u}.', '{u} plucked defeat from the very jaws of triumph. A gift.']
}

export function lossLine(chess, loser, color, reason) {
  const history = chess.history({ verbose: true })
  const moves = Math.ceil(history.length / 2)
  const lead = chess.board().flat().reduce((score, piece) => piece
    ? score + (piece.color === color ? 1 : -1) * ({ p: 1, n: 3, b: 3, r: 5, q: 9 }[piece.type] || 0)
    : score, 0)
  const kind = lead >= 3 ? 'threw' : history.length && moves <= 12 ? 'quick' : history.some(move => move.captured === 'q' && move.color !== color) && lead < 0 ? 'queen' : reason
  return pick(LOSS[kind] || LOSS.checkmate).replace('{u}', loser).replace('{n}', moves)
}

export const roastLine = user => pick(GENERAL).replace('{u}', user)

const BOOK = Object.entries({
  'e4': 'King’s Pawn', 'd4': 'Queen’s Pawn', 'c4': 'English', 'Nf3': 'Réti',
  'e4 e5': 'Open Game', 'e4 c5': 'Sicilian Defence', 'e4 e6': 'French Defence',
  'e4 c6': 'Caro-Kann', 'e4 d5': 'Scandinavian', 'e4 d6': 'Pirc Defence',
  'e4 Nf6': 'Alekhine Defence', 'e4 e5 Nf3 Nc6 Bb5': 'Ruy Lopez',
  'e4 e5 Nf3 Nc6 Bc4': 'Italian Game', 'e4 e5 Nf3 Nc6 d4': 'Scotch Game',
  'e4 e5 Nf3 Nf6': 'Petrov Defence', 'e4 e5 f4': 'King’s Gambit',
  'e4 e5 Nc3': 'Vienna Game', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6': 'Sicilian Najdorf',
  'd4 d5 c4': 'Queen’s Gambit', 'd4 d5 c4 c6': 'Slav Defence',
  'd4 d5 c4 e6': 'Queen’s Gambit Declined', 'd4 d5 Bf4': 'London System',
  'd4 Nf6 Bf4': 'London System', 'd4 Nf6 c4 g6': 'King’s Indian',
  'd4 Nf6 c4 e6 Nc3 Bb4': 'Nimzo-Indian', 'd4 f5': 'Dutch Defence'
}).sort((a, b) => b[0].length - a[0].length)

export const opening = history => BOOK.find(([line]) => (history.join(' ') + ' ').startsWith(line + ' '))?.[1]
