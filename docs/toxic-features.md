# toxic-baileys extra features

## Own-mention tag (.ptag style)

Tag everyone in a group so each person sees their own mention. Normal mentions show the same text to everybody, so this sends one encrypted participant node per person, each with that person's own mention text.

How it works:

1. Get group metadata, note `addressingMode` (lid or pn) and filter out yourself.
2. Chunk participants, 12 at a time, with a short pause between chunks.
3. For each chunk call `getUSyncDevices` for the participants, then `assertSessions` so every device has a session.
4. Build participant nodes with `createParticipantNodes`, one node per user carrying their own mention text, plus a `deviceSentMessage` for your own devices.
5. Send a raw message stanza with `sendNode`: `enc` child type `skmsg`, the participant nodes, and a device-identity node from `encodeSignedDeviceIdentity` when needed.
6. Add a per-group cooldown, 10 seconds is sane, so it cannot be spammed.

## Purple close-friends group status

Post a group status with the purple close-friends ring.

1. Wrap the content in `groupStatusMessageV2`, same as a normal group status.
2. On the inner message `contextInfo` set `isGroupStatus: true` and `statusAudienceMetadata: { audienceType: 1, listName: 'Toxic-MD', listEmoji: '💜' }`. Audience type 1 is CLOSE_FRIENDS in the proto.
3. The stock proto only knows `audienceType`. Patch `proto.ContextInfo.StatusAudienceMetadata.encode` to also write `listName` as field 2 and `listEmoji` as field 3, and `fromObject` to keep them. Restore the originals after sending.
4. For media, upload first with `prepareWAMessageMedia`, then put the audience metadata on the media message contextInfo.
5. Relay with `relayMessage`, `awaitServerAck: true`, and additional node `{ tag: 'meta', attrs: { is_group_status: 'true' } }`.
6. Text statuses look best with white text on a purple background, for example textArgb 0xffffffff and backgroundArgb 0xff7b2ff7.

## Premium sticker

Turn a normal sticker into a premium sticker.

1. Patch `proto.Message.StickerMessage` encode/fromObject so `premium` is written as field 24. The encoded check is the bytes c00101.
2. Unwrap the quoted message through ephemeral, viewOnce, viewOnceV2, viewOnceV2Extension and lottieStickerMessage wrappers, then download the sticker.
3. Upload it back with `prepareWAMessageMedia({ sticker: buffer, isAnimated })`.
4. Set width, height and isAnimated on the sticker message, then set `stickerMessage.premium = 1`.
5. Send with `generateWAMessageFromContent` plus `relayMessage`. No .was conversion is needed.

## Socket helpers

These ship on the socket, no extra setup:

```js
await sock.sendPurpleGroupStatus(groupJid, { text: 'hello 💜' })
await sock.sendPurpleGroupStatus(groupJid, { image: buffer, caption: 'Toxic-MD' })
await sock.sendPremiumSticker(chatJid, { sticker: buffer, isAnimated: false })
await sock.sendRichMessage(chatJid, { text: 'Toxic-MD', code: "console.log('hi')" })
await sock.sendRichMessage(chatJid, {
  text: 'Toxic-MD',
  table: 'Head,Value;Bot,Toxic-MD',
  media: { kind: 'image', buffer, mimetype: 'image/jpeg', fileName: 'toxic.jpg' }
})
await sock.participantTag(groupJid)
await sock.participantTag(groupJid, { formatText: jid => `Hii @${jid.split('@')[0]}` })
```

- `sendPurpleGroupStatus(jid, content)` - text, image, video, audio or sticker. Options: `caption`, `mimetype`, `gifPlayback`, `ptt`, `listName`, `listEmoji`, `textArgb`, `backgroundArgb`. Returns the message id.
- `sendPremiumSticker(jid, content)` - `sticker` buffer, optional `isAnimated`, `width`, `height`, `premium` (default 1, proto field 24). Returns the message id.
- `sendRichMessage(jid, content)` - `text`, `code`, `codeLanguage`, `table` as `Head,Value;Bot,Toxic-MD` or rows array, `tableTitle`, and `media` with `kind` image/video/document/audio/sticker, `buffer`, `mimetype`, `fileName`. Media goes through the Jarvis unified response path. Returns the message id.
- `participantTag(jid, options)` - own-mention tag for every other participant. Options: `text`, `formatText`, `chunkSize` (default 12), `chunkDelayMs` (default 1500). Add your own per-group cooldown in the bot. Returns the message id.

Builders are exported too for custom sends: `buildRichResponse`, `highlightCode`, `patchPremiumSticker`, `makeToxicFeatures`.
