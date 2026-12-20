import P from 'pino'
import type { BaileysEventMap } from '../../Types'
import { makeEventBuffer } from '../../Utils/event-buffer'

const logger = P({ level: 'silent' })

describe('event-buffer buffered group and contact updates', () => {
	const GROUP = '120363000000000001@g.us'
	const CONTACT = '6281200000001@s.whatsapp.net'

	it('merges a second groups.update for the same group instead of dropping it', () => {
		const ev = makeEventBuffer(logger)
		const received: BaileysEventMap['groups.update'] = []
		ev.on('groups.update', updates => received.push(...updates))

		ev.buffer()
		ev.emit('groups.update', [{ id: GROUP, subject: 'first' }])
		ev.emit('groups.update', [{ id: GROUP, desc: 'second field', announce: true }])
		ev.flush()

		expect(received).toHaveLength(1)
		expect(received[0]).toMatchObject({ id: GROUP, subject: 'first', desc: 'second field', announce: true })
	})

	it('keeps the buffered group author when a later update carries undefined author fields', () => {
		const ev = makeEventBuffer(logger)
		const received: BaileysEventMap['groups.update'] = []
		ev.on('groups.update', updates => received.push(...updates))

		ev.buffer()
		ev.emit('groups.update', [
			{ id: GROUP, subject: 'first', author: CONTACT, authorPn: CONTACT, authorUsername: 'fixture' }
		])
		ev.emit('groups.update', [
			{ id: GROUP, desc: 'second field', author: undefined, authorPn: undefined, authorUsername: undefined }
		])
		ev.flush()

		expect(received).toHaveLength(1)
		expect(received[0]).toMatchObject({
			id: GROUP,
			subject: 'first',
			desc: 'second field',
			author: CONTACT,
			authorPn: CONTACT,
			authorUsername: 'fixture'
		})
	})

	it('keeps contacts.update fields when a contacts.upsert for the same contact follows', () => {
		const ev = makeEventBuffer(logger)
		const upserts: BaileysEventMap['contacts.upsert'] = []
		const updates: BaileysEventMap['contacts.update'] = []
		ev.on('contacts.upsert', contacts => upserts.push(...contacts))
		ev.on('contacts.update', contacts => updates.push(...contacts))

		ev.buffer()
		ev.emit('contacts.update', [
			{ id: CONTACT, name: 'Saved Name', notify: 'Old Notify', imgUrl: 'https://example.invalid/a.jpg' }
		])
		ev.emit('contacts.upsert', [{ id: CONTACT, notify: 'Push Name' }])
		ev.flush()

		expect(updates).toEqual([])
		expect(upserts).toHaveLength(1)
		expect(upserts[0]).toMatchObject({
			id: CONTACT,
			name: 'Saved Name',
			notify: 'Push Name',
			imgUrl: 'https://example.invalid/a.jpg'
		})
	})

	it('does not let an older contacts.update overwrite a history contact absorbed by a later upsert', () => {
		const ev = makeEventBuffer(logger)
		const history: BaileysEventMap['messaging-history.set'][] = []
		const updates: BaileysEventMap['contacts.update'] = []
		ev.on('messaging-history.set', data => history.push(data))
		ev.on('contacts.update', contacts => updates.push(...contacts))

		ev.buffer()
		ev.emit('contacts.update', [{ id: CONTACT, notify: 'Old Notify', imgUrl: 'https://example.invalid/old.jpg' }])
		ev.emit('messaging-history.set', {
			chats: [],
			messages: [],
			contacts: [{ id: CONTACT, notify: 'History Notify' }],
			isLatest: true
		})
		ev.emit('contacts.upsert', [{ id: CONTACT, verifiedName: 'Fixture Biz' }])
		ev.flush()

		expect(updates).toEqual([])
		expect(history).toHaveLength(1)
		expect(history[0]!.contacts).toHaveLength(1)
		expect(history[0]!.contacts[0]).toMatchObject({
			id: CONTACT,
			notify: 'History Notify',
			imgUrl: 'https://example.invalid/old.jpg',
			verifiedName: 'Fixture Biz'
		})
	})
})
