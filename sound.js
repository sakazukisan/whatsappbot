// WhatsApp sound stickers: unofficial format, reverse engineered by the community.
// Baileys lacks these fields, so we append them: Message.134 > .message(1) > Message.26 > StickerMessage.26 (audio)
import { proto, prepareWAMessageMedia, generateMessageIDV2 } from 'baileys'

const encode = proto.Message.encode
proto.Message.encode = function (m, writer) {
  const w = encode.call(this, m, writer)
  if (!m.soundSticker) return w
  const { sticker, audio } = m.soundSticker
  w.uint32(1074).fork().uint32(10).fork().uint32(210).fork()
  proto.Message.StickerMessage.encode(sticker, w)
  w.uint32(210).fork()
  proto.Message.AudioMessage.encode(audio, w)
  return w.ldelim().ldelim().ldelim().ldelim()
}

export async function sendSoundSticker(sock, jid, webp, ogg, animated) {
  const opts = { upload: sock.waUploadToServer }
  const { stickerMessage } = await prepareWAMessageMedia({ sticker: webp }, opts)
  const { audioMessage } = await prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus' }, opts)
  stickerMessage.isAnimated = animated
  await sock.relayMessage(jid, { soundSticker: { sticker: stickerMessage, audio: audioMessage } }, { messageId: generateMessageIDV2(sock.user.id) })
}
