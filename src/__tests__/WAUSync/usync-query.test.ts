import { USyncQuery } from '../../WAUSync/USyncQuery'
import type { BinaryNode } from '../../WABinary'

describe('USyncQuery error parsing', () => {
	it('collects per-user errors and still parses other users', () => {
		const query = new USyncQuery().withContactProtocol().withLIDProtocol()
		const result: BinaryNode = {
			tag: 'iq',
			attrs: { type: 'result' },
			content: [
				{
					tag: 'usync',
					attrs: {},
					content: [
						{
							tag: 'list',
							attrs: {},
							content: [
								{
									tag: 'user',
									attrs: { jid: '111@s.whatsapp.net' },
									content: [
										{ tag: 'contact', attrs: { type: 'in' } },
										{ tag: 'lid', attrs: { val: '900@lid' } }
									]
								},
								{
									tag: 'user',
									attrs: { jid: '222@s.whatsapp.net' },
									content: [{ tag: 'error', attrs: { code: '429', text: 'rate-overlimit' } }]
								}
							]
						}
					]
				}
			]
		}
		const parsed = query.parseUSyncQueryResult(result)
		expect(parsed?.list[0]).toEqual({ contact: true, lid: '900@lid', id: '111@s.whatsapp.net' })
		expect(parsed?.errors).toEqual([{ id: '222@s.whatsapp.net', code: 429, text: 'rate-overlimit' }])
	})

	it('returns errors for error results instead of undefined', () => {
		const query = new USyncQuery().withContactProtocol()
		const parsed = query.parseUSyncQueryResult({
			tag: 'iq',
			attrs: { type: 'error' },
			content: [{ tag: 'error', attrs: { code: '503', text: 'unavailable' } }]
		})
		expect(parsed?.list).toEqual([])
		expect(parsed?.errors).toEqual([{ id: undefined, code: 503, text: 'unavailable' }])
	})
})
