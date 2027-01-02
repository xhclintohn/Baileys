import makeWASocket from './Socket/index.js'

export * from '../WAProto/index.js'
export * from './Utils/index.js'
export * from './Types/index.js'
export * from './Defaults/index.js'
export * from './WABinary/index.js'
export * from './WAM/index.js'
export * from './WAUSync/index.js'
export type { MessageType } from './Types/index.js'
export { ToxicHandler } from './Socket/groupStatus.js'
export type { ToxicMessageType, ToxicSendContent } from './Socket/groupStatus.js'
export { buildRichResponse, highlightCode, makeToxicFeatures, patchPremiumSticker } from './Socket/toxicFeatures.js'
export type {
        ParticipantTagOptions,
        PremiumStickerContent,
        PurpleGroupStatusContent,
        RichMediaKind,
        RichMessageContent,
        ToxicFeaturesDeps
} from './Socket/toxicFeatures.js'
export { Button, ButtonV2, Carousel, AIRich, Toolkit } from './WABuilder/index.js'
export {
	AIRich as RichMessage,
	AIRich as Rich,
	AIRich as RichMsg,
	AIRich as RichAI,
	Button as Buttons,
	Button as Btns,
	ButtonV2 as ButtonsV2,
	ButtonV2 as BtnsV2,
	ButtonV2 as NewButtons
} from './WABuilder/index.js'

export type WASocket = ReturnType<typeof makeWASocket>
export { makeWASocket }
export default makeWASocket
