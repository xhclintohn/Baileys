import type { USyncQueryProtocol } from '../Types/USync'
import { type BinaryNode, getBinaryNodeChild } from '../WABinary'
import { USyncBotProfileProtocol } from './Protocols/UsyncBotProfileProtocol'
import { USyncLIDProtocol } from './Protocols/UsyncLIDProtocol'
import {
	USyncContactProtocol,
	USyncDeviceProtocol,
	USyncDisappearingModeProtocol,
	USyncStatusProtocol,
	USyncUsernameProtocol
} from './Protocols'
import { USyncPictureProtocol } from './Protocols/USyncPictureProtocol'
import { USyncTextStatusProtocol } from './Protocols/USyncTextStatusProtocol'
import { USyncUser } from './USyncUser'

export type USyncQueryResultList = { [protocol: string]: unknown; id: string; pn?: string }

export type USyncProtocolError = {
	code: number
	text?: string
	backoff?: number
}

export type USyncQueryError = {
	id?: string
	protocol?: string
	code?: number
	text?: string
	backoff?: number
}

export type USyncQueryResult = {
	list: USyncQueryResultList[]
	sideList: USyncQueryResultList[]
	errors: USyncQueryError[]
	refresh?: { [protocol: string]: number }
}

export class USyncQuery {
	protocols: USyncQueryProtocol[]
	users: USyncUser[]
	context: string
	mode: string

	constructor() {
		this.protocols = []
		this.users = []
		this.context = 'interactive'
		this.mode = 'query'
	}

	withMode(mode: string) {
		this.mode = mode
		return this
	}

	withContext(context: string) {
		this.context = context
		return this
	}

	withUser(user: USyncUser) {
		this.users.push(user)
		return this
	}

	parseUSyncQueryResult(result: BinaryNode | undefined): USyncQueryResult | undefined {
		if (!result) {
			return
		}

		const protocolMap = Object.fromEntries(
			this.protocols.map(protocol => {
				return [protocol.name, protocol.parser]
			})
		)

		const queryResult: USyncQueryResult = {
			list: [],
			sideList: [],
			errors: []
		}

		const collectError = (node: BinaryNode, id?: string) => {
			queryResult.errors.push({
				id,
				code: node.attrs.code ? +node.attrs.code : undefined,
				text: node.attrs.text || node.attrs.type
			})
		}

		if (result.attrs.type === 'error') {
			const errorNode = getBinaryNodeChild(result, 'error')
			if (errorNode) {
				collectError(errorNode)
			} else {
				queryResult.errors.push({ text: 'error' })
			}

			return queryResult
		}

		const usyncNode = getBinaryNodeChild(result, 'usync')
		const topError = usyncNode ? getBinaryNodeChild(usyncNode, 'error') : undefined
		if (topError) {
			collectError(topError)
		}

		const resultNode = getBinaryNodeChild(usyncNode, 'result')
		for (const { name } of this.protocols) {
			const protocolNode = getBinaryNodeChild(resultNode, name)
			const error = getBinaryNodeChild(protocolNode, 'error')
			if (error) {
				const { code, text, backoff } = error.attrs
				queryResult.errors.push({
					protocol: name,
					code: Number(code) || 0,
					...(text ? { text } : {}),
					...(Number(backoff) > 0 ? { backoff: Number(backoff) } : {})
				})
			} else if (Number(protocolNode?.attrs.refresh) > 0) {
				queryResult.refresh ??= {}
				queryResult.refresh[name] = Number(protocolNode!.attrs.refresh)
			}
		}

		const parseList = (listNode: BinaryNode | undefined): USyncQueryResultList[] => {
			if (!listNode?.content || !Array.isArray(listNode.content)) {
				return []
			}

			return listNode.content.reduce((acc: USyncQueryResultList[], node) => {
				const id = node?.attrs.jid
				const pn = node?.attrs.pn_jid
				if (id) {
					const data: Record<string, unknown> = {}
					if (Array.isArray(node?.content)) {
						for (const content of node.content) {
							if (content.tag === 'error') {
								collectError(content, id)
								continue
							}

							const parser = protocolMap[content.tag]
							if (!parser) {
								continue
							}

							try {
								const parsed = parser(content)
								if (parsed !== null && parsed !== undefined) {
									data[content.tag] = parsed
								}
							} catch (error: any) {
								queryResult.errors.push({
									id,
									code: error?.output?.statusCode || error?.statusCode,
									text: error?.message
								})
							}
						}
					}

					acc.push({ ...data, id, ...(pn ? { pn } : {}) })
				}

				return acc
			}, [])
		}

		queryResult.list = parseList(usyncNode ? getBinaryNodeChild(usyncNode, 'list') : undefined)
		queryResult.sideList = parseList(usyncNode ? getBinaryNodeChild(usyncNode, 'side_list') : undefined)

		return queryResult
	}

	withDeviceProtocol() {
		this.protocols.push(new USyncDeviceProtocol())
		return this
	}

	withContactProtocol(addressingMode?: 'pn' | 'lid') {
		this.protocols.push(new USyncContactProtocol(addressingMode))
		return this
	}

	withStatusProtocol() {
		this.protocols.push(new USyncStatusProtocol())
		return this
	}

	withDisappearingModeProtocol() {
		this.protocols.push(new USyncDisappearingModeProtocol())
		return this
	}

	withBotProfileProtocol() {
		this.protocols.push(new USyncBotProfileProtocol())
		return this
	}

	withLIDProtocol() {
		this.protocols.push(new USyncLIDProtocol())
		return this
	}

	withUsernameProtocol() {
		this.protocols.push(new USyncUsernameProtocol())
		return this
	}

	withPictureProtocol(type: 'image' | 'preview' = 'image') {
		this.protocols.push(new USyncPictureProtocol(type))
		return this
	}

	withTextStatusProtocol() {
		this.protocols.push(new USyncTextStatusProtocol())
		return this
	}
}
