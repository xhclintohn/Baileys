# 1.10.0 (2027-01-02)

### Features
- **Purple group status** - `sendPurpleGroupStatus(jid, content)` posts a close-friends group status with text, image, video, audio or sticker.
- **Premium sticker** - `sendPremiumSticker(jid, sticker)` sends a sticker with the premium flag set, the same way animated Lottie `.was` stickers are marked.
- **Rich message** - `sendRichMessage(jid, content)` sends Meta AI style rich messages with text, highlighted code, tables and media.
- **Participant tag** - `participantTag(jid, text)` tags group members with own-mention participant nodes.

### Fixes
- Message identity keying for the event buffer, retry manager and placeholder resend cache, so messages from different senders no longer collide.
- JID namespace comparison for revoke and poll handling across phone number and LID forms.
- Async event listener errors are caught and logged instead of crashing the socket.
- Duplicate group messages after phone recovery are suppressed.

# 1.9.9 (2026-12-20)

### Documentation
- **npm README fixed** - the cleaned README now shows on the npm package page like it does on GitHub. No code changes from 1.9.8.

# 1.9.8 (2026-12-20)

### Documentation
- **Cleaner README** - emoji use minimised to only where it helps, matching the GitHub README. Repository description simplified. No code changes from 1.9.7.

# 1.9.7 (2026-12-20)

### Features
- **Sticker reactions** - react to a message with a sticker instead of an emoji: `sendMessage(jid, { reactSticker: { key, sticker: { url } } })` (alias `stickerReact`, Buffer and animated stickers supported). Incoming sticker reactions emit `messages.sticker-reaction`, with `getStickerReaction` / `isStickerReactionMessage` helpers. Remove yours with `{ delete: reaction.key }`.
- **Poll add-option** - add an option to an existing poll with `{ addPollOption: { key, optionName } }`, encrypted with the poll secret like poll votes.
- **Group suspension state** - group metadata carries `suspended`, and suspend/unsuspend notifications emit `groups.update`.
- **Argo MEX newsletter decoding** - newsletter metadata replies in Argo format decode correctly, including subscriber counts on fresh Android pairs.

### Fixes
- **Peer sends reach the phone** - peer-category sends are no longer wrapped in `deviceSentMessage`, so placeholder resends and app-state keys actually arrive on the primary device.
- **LID sends fail honestly** - a direct @lid send with no encrypted recipient device now fails with 422 instead of fake success. Secret, protected and me-only sends are exempt.
- **Presence on connect** - presence is sent before the push name is known, so a fresh pairing no longer shows as not connected on the phone.
- **Self-device distribution** - device lists are cached per account and your own devices are filtered out of group/status sender-key distribution.
- **Registration ids are 14-bit** - generated registration ids now use the full 14-bit range instead of 0-255.
- **Reporting tokens keep wrapped content** - wrapped/edited messages recurse into inner content (depth-bounded), and varint decoding is bounds-checked.
- **Binary token map is prototype-safe** - encoding strings like `constructor` or `toString` no longer corrupts binary nodes.
- **Media stream length** - `encryptedStream` no longer double-counts the current chunk, so remote media near the size limit is not wrongly rejected.
- **Empty media keys rejected** - `getMediaKeys` fails clearly on an empty key instead of deriving garbage.
- **Event buffer and LID mapping** - buffered events are no longer dropped on flush, and stale LID-to-phone mappings are refreshed.
- **Pairing and newsletter fixes** - interrupted phone-code pairing recovers, encrypted media type detection unwraps nested messages, community metadata parses correctly, and retry resends encrypt once with the retry budget charged once.
- **Stream errors are mapped like WhatsApp Web** - a `<stream:error>` with no code used to fall back to `badSession` (500), so a harmless drop looked like a dead session and an app could wipe good credentials over it. The mapping now follows WhatsApp Web: a `<conflict>` of type `replaced` is `connectionReplaced` (440), any other conflict is `loggedOut` (401), a stream error with code 516 is `loggedOut`, every other code passes through as before, and a stream error with no code is `connectionLost` (408) so the socket simply reconnects with its credentials intact.

# 1.9.6 (2026-12-07)

### Security
- **Noise certificate chain is actually verified now** — `Curve.verify` always returned true, so the handshake certificate checks were dead code and any certificate would pass. Signatures are now verified for real: the intermediate must be signed by the root, the leaf by the intermediate, and the leaf key must match the server's static key. A `noiseCertificateRoot` socket option lets you pin your own root.
- **Retry receipts can no longer resend other people's messages** — received messages were cached for retries, so a retry receipt for a message you didn't send could make the bot resend it. Only messages the bot itself sent are cached now.
- **A bad stanza can no longer kill the socket** — a malformed incoming stanza used to crash the whole connection. Stanza handler errors are now caught and logged, and each frame is decoded in its own try/catch, so one bad frame ends the frame, not the socket.
- **Media downloads check the host and the file** — downloads previously accepted any URL and never checked the bytes. Downloads now only come from WhatsApp media hosts (or a host you explicitly pass), redirects can't smuggle in credentials or jump to another origin, and full downloads verify the HMAC so a tampered or truncated file is rejected instead of delivered.
- **Link previews can't reach your private network** — preview fetches followed any URL, including loopback and internal addresses. Every resolved address is now checked to be public before connecting, with a 2 MB cap and per-hop re-checks.
- **Auth file names and sender-key groups are sanitised** — backslashes in auth file names could escape the auth folder, and a sender-key distribution for a bogus group id was accepted. Both are now rejected.
- **libsignal 6.0.1** — the Signal library is pinned to the npm 6.0.1 release, which carries the session-entry redaction fix (session keys no longer leak into logs or inspect output).

### Features
- **HD copies with associations** — send a standard image or video, then send its HD copy in a second call with `association: { type: 'HD', parent: sent }`. Baileys links the two with a message association and holds the HD copy until the server acks the standard one, so the receiver sees one message with an HD badge. Any of the 26 WhatsApp association types can be used the same way (`MEDIA_ALBUM`, `MEDIA_POLL`, `HEVC_VIDEO_DUAL_UPLOAD`, ...). `albumParentKey` still works but is deprecated in favour of `association: { type: 'MEDIA_ALBUM', parent }`.
- **Image polls** — polls can now carry images: pass `contentType: 'IMAGE'` and one SHA-256 digest per option in `optionImageHashes`, then send each option image with a `MEDIA_POLL` association to the poll. The option images show on the poll options.
- **Channel edits and deletes** — channel posts can now be edited and deleted the way the official app does: `sendMessage(channel, { edit: key })` and `sendMessage(channel, { delete: key })`. Edits need the original message id; deletes also need its server id (from the publish ack or `messages.update`), and a delete waits for any outstanding publish ack first.
- **Channel media uploads carry their handle** — channel images, videos and stickers now upload through the channel media path and send their `media_id`, so the server can match the post to its upload. Channel documents keep the regular path.

### Fixes
- **WhatsApp version bumped** — pinned version is now `[2,3000,1057620564]`; the version fallback now reads the live `baileys-version.json` instead of a dead URL.
- **Call timeouts no longer lose the call** — a call that timed out used to wipe the cached offer, so the plain terminate that follows arrived without metadata. Timeouts keep the offer now, and the group JID and date are restored from it.
- **Group tag removals emit their update** — removing a member tag previously emitted nothing because the handler required a label to be present. Removals now emit `group.member-tag.update` with an empty label.
- **Privacy settings fetch no longer throws on empty results** — a missing privacy node used to crash the fetch. It now returns the cached settings (or an empty object) instead.
- **Animated WebP stickers are detected** — sticker sends now auto-detect animated WebP from the file bytes, so an animated sticker animates without passing `isAnimated` by hand.
- **Slow uploads get a full minute** — media uploads over the Node HTTP path now time out after 60 seconds of inactivity instead of hanging, and the file stream is destroyed on timeout so nothing leaks.
- **Videos carry their length and size** — video sends now read duration, width and height from the file itself when the caller doesn't supply them, so the receiver sees the right length and dimensions. Cached uploads no longer let an `undefined` override wipe a stored duration.
- **Own-device echoes keep their context** — messages sent from the linked phone arrived as `deviceSentMessage` and lost their outer context (associations, secrets). The whole outer context is now merged under the inner message, so HD pairs and edits sent from the phone keep working.

# 1.9.5 (2026-12-07)

### Features
- **Group music status** — new `sock.sendGroupMusicStatus(jid, { video, caption, music })` posts a group status video with an embedded music track, the way the official app does with its music sticker: the song's title, artist and artwork ride inside the video as an embedded-music annotation plus a MUSIC status attribution, so the group status shows the player UI and the song info.
- **Premium stickers** — sticker content now accepts `premium: 1`, which sets the premium flag on the outgoing sticker so WhatsApp treats it as a premium (animated Lottie) sticker. Works with `application/was` Lottie sticker payloads.

### Fixes
- **Status reactions actually land now** — reacting to a contact's status silently did nothing: WhatsApp rejects (error 400, no error surfaced) status sends whose sender-key addressing mode does not match the recipient JID form, and sends that mix `@lid` and `@s.whatsapp.net` recipients. Status sends now infer the addressing mode from the recipient list, and reactions filter the recipient list to the same JID form as the reaction key's participant. Auto-like on statuses works again for both LID and phone-number contacts.
- **Contacts' statuses are received now** — WhatsApp delivers contacts' statuses as top-level `<status>` stanzas, which the socket acked and dropped, so bots never saw them (auto-view/auto-like had nothing to act on) and unacked ones could stall offline delivery. They are now decrypted and emitted as normal `status@broadcast` messages, then acked. Newsletter status stanzas are acked too.
- **Large-group sends no longer freeze the socket** — participant encryption for group sends ran for every recipient device in one giant `Promise.all`, starving timers and WebSocket I/O on big groups. Encryption now runs in small batches that yield between rounds.
- **A non-101 WebSocket upgrade no longer hangs the connection** — if the server answered the upgrade with anything other than 101, the socket waited forever instead of failing. It now errors out so reconnect logic can take over.
- **Busy accounts stop going deaf** — the pre-key pool on the server could sit at ~5 keys for busy accounts, so some senders silently never reached the bot. Refills now top the pool back up to the full count, and overlapping refill requests wait for the in-flight upload and cover only the remainder instead of dropping the request.
- **Auth transaction storage no longer leaks per socket** — each auth store created its own `AsyncLocalStorage`, leaking heap on multi-socket setups. Stores now share one module-level storage with per-store slots, so transactions stay isolated without the leak.

# 1.9.4 (2026-12-02)

### Fixes
- **Group status likes are no longer wrapped as group statuses** — everything arriving on the `<status>` channel from a group was wrapped in `groupStatusMessageV2`, including `reactionMessage` likes (reactions to a group status travel the status channel too). Bots moderating group statuses therefore saw a like as a status post by the liker. Reactions, protocol messages, poll votes and event responses are now emitted unwrapped, so only real status content carries the group-status wrapper.

# 1.9.3 (2026-11-30)

### Fixes
- **Pairing no longer dies on a late 401** — `startPairing` treated any 401 close as "Logged out" and gave up instantly, even when the user had already entered the code and pairing had actually completed. It now checks the saved creds on disk: if pairing succeeded, it reconnects and finishes normally; if a code was already sent, it retries a couple of times before failing.
- **Pre-pairing notification ack no longer throws** — `sendMessageAck` read `creds.me!.id`, which is undefined before pairing, so the ack for the `companion_reg_refresh` notification during QR pairing never reached the server ("failed to ack notification" in logs). It now uses `creds.me?.id`; notification acks go out pre-pairing and registered message acks keep their `from` attribute.
- **Payment sends return the sent message** — the PAYMENT case in `sendMessage` returned the relay result (a message id string) instead of the `WAMessage`, the same contract bug fixed for interactive/product sends in 1.9.2. It now returns the message, so `.key` works on payment sends.
- **Connection errors say why the socket closed** — the WebSocket close handler now appends the close code (and reason when present) to the "Connection Terminated" error, so server recycling (1000/1001), dead connections (1006) and server faults (1011–1013) are distinguishable in logs. The disconnect reason/status code is unchanged, so reconnect behavior is unaffected.

# 1.9.2 (2026-11-29)

### Features
- **Group statuses are received now** — group status posts arrive as `<status>` stanzas, which the socket previously acked and dropped. They are now decrypted and emitted as normal `messages.upsert` events wrapped in `groupStatusMessageV2`, so bots can detect and moderate them. If decryption fails (missing sender key), a retry receipt is sent so the phone re-sends with the key.
- **Delete a group status** — new `sock.deleteGroupStatus(jid, key)` deletes a group status post the way the official app does: a bare REVOKE protocol message encrypted with the group sender key and sent on the status channel. Regular message deletes are ignored by WhatsApp for group statuses.
- **Link previews on text group statuses** — `sendGroupStatus` now resolves link previews for text content, so a posted link shows its preview card instead of the bare URL.

### Fixes
- **Poll votes actually count now** — `sendPollVote` was relaying the vote without the `<meta polltype="vote" content_type="add_on">` stanza node that real votes carry, so WhatsApp never processed it as a vote. The node is now attached.
- **Sender keys no longer evict each other** — duplicate sender-key distributions pushed duplicate states into the 5-slot sender key record and could evict the real key, breaking group decryption after a while. Distributions for a known key now only fast-forward its chain.
- **Interactive sends return the sent message** — `sendMessage` with interactive, interactive-button or product content returned the relay result (a message id string) instead of the sent `WAMessage`, so `.key` was undefined for callers. It now returns the message like every other send.
- **Group message decryption on GitHub installs** — the committed `lib/Utils/decode-wa-message.js` had drifted from source and routed sender-key (`skmsg`) payloads to the wrong decryptor, returning empty bytes. It is now synced with the source build.

# 1.9.1 (2026-11-28)

### Fixes
- **Solid chat theme colors actually change the background now** — `setChatThemeColor` was sending the light/dark colors as hex strings in the `colorLight`/`colorDark` proto fields, which WhatsApp silently ignores, so only the bubble colors of preset themes ever changed. The colors now go out as ARGB numbers in the `backgroundLightArgb`/`backgroundDarkArgb` fields (the format the official app uses), so a solid color theme recolors the whole chat background, with or without the doodle pattern. Hex strings (`colorLight: '#FF69B4'`) are still accepted and converted.

### Features
- **One-call chat wallpaper** — new `sock.setChatWallpaper(jid, image, options)` uploads an image buffer (or `{ url }`) as encrypted `chat-wallpaper-image` media and applies it as the chat background in one call, for DMs and groups. Pre-uploaded media (`{ directPath, mediaKey, fileEncSha256, fileSha256 }`) is accepted too, and `dimLevel` controls how much the image is dimmed behind messages.

# 1.9.0 (2026-11-27)

### Features
- **Reporting suite** — report spam the way the official app does. `sock.reportSpam(messages)` sends one report per message with the verifiable message content attached and returns the server's `reportId` for each; `sock.reportSpam(jid)` (or `sock.reportTarget(jid)`) reports a contact, group or channel by JID in a single report. Ready-made wrappers cover the common cases: `reportContact`, `reportGroup`, `reportStatus`, `reportNewsletter`, `reportChannelStatus`, `reportEvent`, and `reportAndBlock` for the report-and-block action. All 36 official report flows are exported as `SPAM_FLOWS` (plus `SPAM_REPORT_REASONS`), so reports land in the right review queue. Reporting alone blocks nobody — the reported account receives nothing.

# 1.8.9 (2026-11-27)

### Features
- **Sound stickers** — stickers with audio now decode properly instead of arriving as empty messages. The proto definitions gained the sound-sticker fields (`Message.audioStickerMessage` wrapper, plus `premium`, `emojis` and `audioMessage` inside `StickerMessage`), and incoming sound stickers unwrap to a regular `stickerMessage` with the audio attached, so `getContentType` and media downloads work as usual.
- **Proto tooling fix** — `WAProto/GenerateStatics.sh` now runs from its own folder, so regenerating the proto definitions works from the repo root (it previously failed with a missing-file error). The `WAProto.proto` text was also synced with the shipped definitions for the sound-sticker fields.

# 1.8.8 (2026-11-27)

### Features
- **Compact sessions** — `useSqliteAuthState()` is now fully shipped (it existed in the source but was never compiled into the package). Your whole session lives in one small SQLite database file (built-in `node:sqlite`, Node 22.5+, no extra packages) instead of thousands of JSON files. Old pre-keys are pruned automatically (`maxPreKeys`, default 100), the database compacts itself on startup when it passes `compactThresholdBytes` (default 3 MB), and an optional `encryptionKey` encrypts the session at rest with AES-256-GCM. Existing multi-file sessions migrate in place with `migrateFromFolder` — no re-pairing. The returned object also exposes `compact()` and `prunePreKeys()` helpers.
- **Pre-key pruning for multi-file sessions** — `useMultiFileAuthState(folder, { maxPreKeys: 100 })` now optionally deletes old pre-key files beyond the newest N, so long-running bots stop accumulating thousands of dead key files. Off by default.
- **Status docs** — the README now documents posting your own status to groups and private contacts with `sendStatusMention` (group JIDs expand to participants) and choosing a status audience with `statusJidList`.

# 1.8.7 (2026-11-26)

### Features
- **Chat themes** — set WhatsApp's built-in chat theme presets or a solid background color on any chat or group. New socket methods `setChatTheme(jid, theme)`, `setChatThemeColor(jid, { backgroundLightArgb, backgroundDarkArgb, isDoodleEnabled })` and `clearChatTheme(jid)`, plus the `CHAT_THEMES` preset list exported from the package. Solid colors go through the `colorLight`/`colorDark` proto fields, so custom colors actually apply. See the Chat Themes section in the README.
- **Stealth device targeting types** — the `isSecret`, `protected` and `me` relay options are now declared in the shipped type definitions (the runtime support was already there).

# 1.8.6 (2026-11-26)

### Features
- **View-once sender copies kept for 24 hours** — `handleViewOnce` now retains sender copies for `senderCopyCacheMs` (default 24 hours, was effectively 5 minutes), and copies that were recovered keep their downloaded buffer, so a view-once can still be retrieved long after it arrived even if WhatsApp has deleted the media since. The returned handler gains `getSenderCopy(senderJid, type?)` and `downloadSenderCopy(senderJid, type?)` for fetching a cached copy on demand, for example when someone replies to an old view-once.

# 1.8.5 (2026-11-26)

### Features
- **Pairing handler** — `startPairing(number, options)` generates a pairing code fast (requested on the QR event with no artificial delay, the on-WhatsApp check raced against a 1.5s cap so it cannot block the code), re-registers the same code across reconnects so the code the user already has stays valid, and hands back a base64 session ID on connect through `onConnected`. Also exports `isPairingActive(number)` and `buildSessionId(authDir)`. See the Pairing Handler section in the README for a full example.
- **WMex Argo responses** — when WhatsApp answers a WMex query with an Argo-encoded payload (mobile/Android platform clients), `executeWMexQuery` now throws a clear Boom carrying the raw buffer instead of crashing on JSON.parse, and `newsletterMetadata` recovers the channel JID from the Argo payload so invite lookups keep working.
- **View-once handler** — `handleViewOnce(sock, options)` watches incoming messages, detects view-once media, downloads it, and recovers it from the sender's own keyed copy when WhatsApp withholds the keys (the unavailable-stub case). Also exports `getViewOnceMedia(content)` and `downloadViewOnceMessage(sock, message)`. The README now covers sending view-once and handling incoming view-once end to end.

# 1.8.4 (2026-11-25)

### Features
- **Chat wallpaper** — set a custom group chat wallpaper/theme image. Adds the `chat-wallpaper-image` media type (upload path `/mms/chat-wallpaper-image`, `Chat Wallpaper` media keys) and tags `CHAT_THEME_SETTING` protocol messages with the `chat_theme` envelope (`type="media"`, `mediatype="chat_theme"`) so Android applies them. See the Chat Wallpaper section in the README for a ready-to-use helper.

# 1.8.3 (2026-11-25)

### Fixes
- **Removed a stray sync-value log line** — the "requested the missing sync value from the phone" message was printed through Baileys' default logger instead of the socket logger, so it showed up even when the socket logger was set to silent. The auto-resolve still runs and logs its own errors; only the extra info line is gone.

# 1.8.2 (2026-11-24)

### Features
- **Android 13 is now the default browser** — new sessions present as Chrome on Android 13 instead of macOS Chrome
- **Poll voting** (ported from Casper-Tech-ke/baileys) — `sendPollVote(jid, pollCreationMessageKey, options, pollInfo)` votes on a poll by option name, encrypting the vote with the poll creation message's secret; the voter JID is the bot's LID in LID-addressed groups so the vote actually counts, and poll votes are now hidden on decrypt failure like pins and reactions
- **Message pinning** (ported from Casper-Tech-ke/baileys) — `pinMessage(jid, key, duration)` pins a message for everyone (24h, 7 days or 30 days) and `unpinMessage(jid, key)` removes the pin; pinning refuses a message that is not in the chat's store instead of sending a pin the server would flag
- **Sync key auto-resolve** (ported from Casper-Tech-ke/baileys) — on connect, a session whose stored app-state sync key is missing asks the phone for it once, so archive/clear and other app-state operations stop failing on imported sessions
- **Offline status routing** (ported from Casper-Tech-ke/baileys) — top-level `<status>` stanzas received while offline are now queued to the channel-status handler instead of dropped

### Fixes
- **View-once sends are now marked at the stanza level** (upstream #2837, #2847) — outgoing view-once image, video, round video and audio (including inside disappearing messages) carry `<meta view_once="true"/>`, and the media type is read from the unwrapped content, so the receiver shows them as view-once
- **Sender keys are only remembered for devices that actually got one** (upstream #2891) — a failed SKDM encryption no longer marks the device as done, so the next send retries it instead of silently skipping it
- **Server encrypt notifications no longer crash without a count** (upstream #2924) — digest and post-quantum pre-key notifications are handled instead of crashing on a missing `<count>`; a digest check that times out is reported as failed, never as OK
- **Restored message retry limits survive a restart** (upstream #2888) — retry counts read back from the cache are restored into the retry manager (non-finite values clamp to the limit) instead of being reset
- **Media downloads no longer use the placeholder host** (upstream #2900) — a media URL on `a.whatsapp.net` falls back to `mmg.whatsapp.net` via the message's direct path
- **Dropped downloads now error instead of hanging** (upstream #2923) — encrypted media downloads use `pipeline` so a connection dropped mid-body errors the returned stream
- **WhatsApp version bumped to 2.3000.1054660005** (Casper's live-proven version)

# 1.8.1 (2026-11-13)

### Fixes
- **Media group statuses now carry the same status info WhatsApp itself sends** — image, video, audio and sticker statuses posted through `sendGroupStatus` now include the group-status attribution (author LID, falling back to the phone-number JID), the poster status id, and the E2EE media-key domain info on the media message, matching a status posted from the official app. Text statuses are unchanged.

# 1.8.0 (2026-11-12)

### Features
- **Group statuses now use the real group-status mechanism** (ported from Casper-Tech-ke/baileys) — `sendGroupStatus(jid, content, options)` wraps the content in `groupStatusMessageV2` and relays it to the group, so the status actually shows inside the group; background colour and font options are supported for text statuses

### Breaking changes
- **`sendGroupStatus` has a new signature** — it used to take `(content, jids)` and post through the status-mentions mechanism, which never produced a real group status. It now takes `(jid, content, options)` like Casper's. `sendStatusMention` is unchanged and still uses the old mechanism.

# 1.7.1 (2026-11-12)

### Fixes
- **All 91 pre-existing TypeScript errors fixed** — `tsc -P tsconfig.build.json --noEmit` now reports 0 errors. Every fix is type-level only (missing type exports, annotations, and casts matching what the code already does at runtime): the compiled `lib/*.js` output is unchanged, and only the matching `lib/*.d.ts` declarations were updated. One latent error the fixes unmasked (a `logger` option the generator already reads) is fixed too.

# 1.7.0 (2026-11-12)

### Features
- **Channel statuses — send and receive** (ported from Casper-Tech-ke/baileys) — `sendChannelStatus(jid, content, options)` posts a channel admin's 24h status via a top-level `<status>` stanza, and incoming channel statuses now arrive as a `newsletter.status` event instead of being invisible; the existing `<status>` ack for personal statuses is unchanged
- **Payment messages** — `requestPayment`, `sendPayment`, `declinePaymentRequest`, `cancelPaymentRequest`, and `sendPaymentInvite` send WhatsApp payment request/card messages (amounts in major units, 7-day request expiry); moving money still needs a payment provider
- **Sticker packs** — `sendStickerPack(jid, pack)` sends up to 60 WebP stickers plus a tray icon as one `stickerPackMessage` the receiver can add to their collection, with a dependency-free ZIP writer and `sticker-pack` media types
- **Full-image profile pictures** — `updateProfilePicture(jid, content, { full: true })` uploads the image as-is with no crop or padding (scaled to fit WhatsApp's 640 limit, aspect kept); the default 640x640 center crop is unchanged
- **Delete and clear chat upgrades** — `deleteMessage(jid, key)` deletes a message for everyone (admin delete in groups), `deleteMessageForMe(jid, key, timestamp, deleteMedia?)` deletes one message for yourself only, and `clearChat` now takes `{ deleteStarred: false }` to keep starred messages; a clear done on another device now surfaces as `chats.update` with empty `messages`
- **Article cards** — `sendArticleCard(jid, card)` sends a text message with a link-preview card (title, body, URL, thumbnail)
- **Premium sticker flags** — stickers can now carry `isAiSticker`, `isAvatar`, `isLottie`, and `accessibilityLabel`
- **Markdown tables to AI rich responses** — `parseMarkdownTables` / `markdownToAIRichResponse` convert Markdown pipe tables and prose into native AI rich-response submessages (utility only, not wired into `sendMessage`)
- **Peer messages and app-state sync key requests** — `sendPeerMessage` is now exposed (the peer-data-operation sender is built on it), and `requestAppStateSyncKey(keyIds)` asks the phone to share missing app-state sync keys
- **Username query IDs can be patched at runtime** — `setUsernameQueryIds` updates the MEX query IDs without a new release, for when WhatsApp rotates them server-side
- **LID lookups are first-class socket functions** — `getPNForLID`, `getPNsForLIDs`, `getLIDForPN`, `getLIDsForPNs` are now on the socket directly

### Fixes
- **LID-to-phone lookups no longer add a `:0` device suffix** — `getPNForLID` now returns the plain phone JID for device 0, matching the LID side, so plain `===` comparisons against the phone number work

# 1.6.0 (2026-10-20)

### Features
- Added `Browsers.android` companion profile (upstream #2201) so sessions can present as Android, e.g. for receiving view-once media

### Fixes
- **Pairing code rejected by WhatsApp (key derivation)** — `derivePairingCodeKey` now uses PBKDF2-SHA256 with 131,072 iterations, matching WhatsApp's protocol; the old HKDF-derived key could never be decrypted by the phone, so every pairing code failed while QR worked
- **Pairing request flow hardened** (upstream #2559) — `companion_hello` is now sent via `query()` so server rejections surface as real errors instead of a silently dead code; requests queue until `pair-device` is received; a second concurrent request is rejected; `creds.me` is only set after the server accepts; the `companion_platform_display` value is normalized to a WhatsApp-accepted browser/OS pair; pending requests are rejected if the connection closes mid-pairing
- **Retry receipts now inject the E2E session bundle** (upstream #2507) — when a peer's retry receipt carries a key bundle, the session is injected before resending; registration-id mismatches and base-key collisions on repeated retries now delete the stale session; group/status resends embed the sender-key distribution message (SKDM) so recipients can decrypt
- **Pre-key uploads deduplicated** — a re-issued `PreKeyLow` notification with the same stanza id no longer triggers a second concurrent pre-key upload (mirrors WA Web)
- **No more retry receipts for undecryptable own messages** (upstream #2864) — echo messages from your other devices are acked instead of requested again, which previously made the server tear the stream down (fake 500 "bad session" closes)
- **Top-level `<status>` stanzas are acked** (upstream #2866) — accounts receiving statuses as a `<status>` stanza no longer get their stream ended by the server ~50 minutes in
- **Multi-file auth state is written atomically** (upstream #2855) — writes go to a temp file and are renamed over the target, so a crash mid-write can no longer corrupt `creds.json` and silently reset the session; existing file permissions are preserved
- **Message stanza validation** — stanzas missing an `id` or `from` attribute now fail with a clear error instead of being decoded with undefined values
- **Peer-routed self stanzas decode as `fromMe`** — history-sync / app-state stanzas routed from your own device (no `recipient` attribute) are marked `fromMe`, so self-only protocol message handlers run on them

# 1.5.2

### Fixes
- Newsletter/channel media upload now uses `/newsletter/newsletter-*` paths with `server_thumb_gen=1` so directPath is `/m1/` and images/videos appear in channels (was `/o1/` via `/mms/*`, ACK 479)

# 1.5.1

### Features
- Chat helpers: `archiveChat`, `clearChat`, `deleteChat`, `pinChat`, `muteChat`, `markChatRead` (thin wrappers over `chatModify`)
- Calls: `acceptCall`, `terminateCall` alongside existing `rejectCall`
- `sendGroupStatus` alias for status/group story sends (same path as `sendStatusMention`)

### Updates
- WA web version bumped to `[2, 3000, 1049110567]`

# 1.5.0

### Features
- Meta AI (Hatch): `sendMetaAI(text, opts)` for 1:1 and group invoke with messageSecret, botMetadata, and `<bot>` persona node
- `extractMetaAiText()`, `textFromRichResponse()`, `parseUnifiedResponseData()`, `decodeUnifiedResponseInPlace()` for Meta AI reply shapes
- `decryptMsmsgBotMessage` / `decodeDecryptedMsmsgMessage` helpers for bot msmsg payloads

### Fixes
- `@bot` / Meta AI JIDs are enumerated as device 0 and included in Signal pre-key fetch so prompts encrypt and reach the bot
- `isJidBot` now also matches `@bot` server JIDs

# 1.4.0 (2026-10-01)

### Features
- Integrated advanced offline-resume controller from vansnowi/baileys for adaptive offline batch requests, proper drain finalization (complete vs degraded), and accurate receivedPendingNotifications signaling
- Upgraded offline-node-processor with pending/processed/failed counters, waitForIdle, onStanzaProcessed, dispose, and more robust FIFO processing with compacting
- Added `isSecret`, `protected`, and `me` options to `relayMessage` / `MessageRelayOptions` for recipient-only, primary-device-only, and exclude-linked-devices delivery modes (from vansnowi/baileys)
- Added `useSqliteAuthState` (Node 22.5+ `node:sqlite`) with optional multi-file migration (from vansnowi/baileys)
- Added persistent `history-chunk-queue` state machine for ordered history-sync apply + completion receipts (from vansnowi/baileys)
- Added `richMenu` (quick-reply / carousel cards with optional image header and open-URL footer) and `sendHtml` (render raw HTML via rich response) from vansnowi/baileys

### Fixes
- Fixed history sync / offline message receiver bugs: faster start after the bot has been offline for hours by coordinating offline batch refill with local queue drain and only flushing the event buffer after the server terminal and local processing complete
- Offline drain timeout reports degraded status instead of falsely claiming full success

### Notes
- Added SocketConfig options: offlinePendingFlushTimeoutMs, offlineBatchSize, offlineRefillThreshold, ignoreOfflineMessages
- connection.update now may include offlineDrainStatus: 'complete' | 'degraded'
- `participant: { jid }` already existed; now pairs with isSecret/protected/me for fine-grained device targeting

# 1.3.0 (2026-08-13)

### Fixes
- Synced with upstream Baileys 7.0.0-rc14 to resolve the 405 disconnection issue: Windows client payload now reports `WIN_HYBRID` instead of the retired `WIN32` sub-platform, and the WA Web version was bumped to `2.3000.1043857760`
- Switched the `libsignal` dependency from a git URL to the published npm package (`^6.0.0`), which should mean fewer install failures on hosts that can't clone from GitHub during install
- Implemented `getSenderKeyDistributionMessage`, `hasSenderKey`, `getSessionInfo`, and `close()` on the signal repository — these were already declared in the types but never actually implemented
- `decodeSyncdMutations` no longer aborts the entire app-state sync when it hits one corrupted or undecryptable record; it now skips just that record and keeps going, while still surfacing real missing-key errors so the retry flow can recover properly
- Fixed a hardcoded MAC validation flag in the app-state patch decoder that was ignoring the caller's `validateMacs` setting
- History-sync buffering now correctly merges and dedupes `pastParticipants` across chunks instead of dropping the field
- Added automatic recovery for 463 (account-restriction) ack errors: the client now proactively re-issues privacy tokens instead of just logging a warning, and reachout-timelock ack errors now trigger a state refresh
- Rebuilt mex/GQL notification handling (`NotificationUserReachoutTimelockUpdate`, `MessageCappingInfoNotification`, linked-profile LID mapping) and device-list notifications now update the device cache directly instead of only logging

### Notes
- Reviewed every file upstream changed in rc14, including the ones with very large raw diffs (messages-send.ts, messages-recv.ts, Message.ts). Most of that size turned out to be diff noise from this fork's own custom features (username API, WABuilder buttons, `toxicHandler`, `sendInteractive`) not existing upstream — none of that was touched
- Did not port the retry-receipt session-bundle injection upstream added, since it would need to be woven into this fork's already more advanced auto-session-recreation logic in `sendMessagesAgain`, and I'd rather leave that working code alone than risk it without being able to run a build here

# 1.2.4 (2026-08-13)

### Fixes
- Synced with upstream Baileys 7.0.0-rc14 to resolve the 405 disconnection issue: Windows client payload now reports `WIN_HYBRID` instead of the retired `WIN32` sub-platform, and the WA Web version was bumped to `2.3000.1043857760`
- This release intentionally stays scoped to the disconnect fix — upstream's broader rc14 changes (mex notification handling, LID mapping updates, and a libsignal dependency migration) touch code that overlaps with this fork's custom modules and are being reviewed separately before merging, so nothing else changed here

# 1.2.0 (2026-07-08)

### Features
- Added a proper username API — `checkUsername`, `setUsername`, `deleteUsername`, `getMyUsername`, `setUsernamePin`, `findUserByUsername`, `fetchContactUsernames`, `checkUsernameMulti`, `getUsernameRecommendations`
- Added `USyncPictureProtocol` and `USyncTextStatusProtocol` for fetching profile pictures and text statuses via USync
- Added `AIRich`, `Button`, `ButtonV2`, `Carousel`, and `Toolkit` (`WABuilder` module) — rich message builders for interactive buttons, carousels, and Meta AI-style responses with inline citations, hyperlinks, LaTeX, code blocks, and tables
- Added `sendInteractive` (also callable as `inappsignup` / `inapp_signup`) — sends interactive buttons, but automatically falls back to plain text when the bot's paired device is iOS
- Added shorter import aliases: `AIRich` as `RichMessage` / `Rich` / `RichMsg` / `RichAI`, `Button` as `Buttons` / `Btns`, `ButtonV2` as `ButtonsV2` / `BtnsV2` / `NewButtons`
- Added `host` option to `downloadContentFromMessage` for overriding the media host manually
- Added `groupOnlineCount` to presence updates when WhatsApp includes it
- Added `destroy()` on the event buffer, actually clearing timers and listeners on socket end (previously called but never implemented)

### Fixes
- Confirmed protection against the message-spoofing/app-state-corruption issue from GHSA-qvv5-jq5g-4cgg (CVE-2026-48063) — spoofed history-sync, app-state-key-share, and placeholder-resend-response payloads not sent from your own account are dropped
- `generateProfilePicture` now crops from the center instead of the top-left corner, so non-square photos no longer come out lopsided
- App state sync no longer throws and kills the whole sync on a single bad patch or a hash mismatch — it now logs a warning and continues
- LID mapping store rewritten to batch and coalesce concurrent lookups, plus a proper `close()`
- Dropped spoofed "self-only" protocol messages (history sync notifications, app state key shares, etc.) that don't actually come from `fromMe`
