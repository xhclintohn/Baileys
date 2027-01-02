import { Boom } from '@hapi/boom';
import { exec } from 'child_process';
import * as Crypto from 'crypto';
import { once } from 'events';
import { createReadStream, createWriteStream, promises as fs, WriteStream } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pipeline, Readable, Transform } from 'stream';
import { finished } from 'stream/promises';
import { URL } from 'url';
import { proto } from '../../WAProto/index.js';
import { DEFAULT_ORIGIN, MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP, NEWSLETTER_MEDIA_PATH_MAP } from '../Defaults/index.js';
import { getBinaryNodeChild, getBinaryNodeChildBuffer, jidNormalizedUser } from '../WABinary/index.js';
import { aesDecryptGCM, aesEncryptGCM, hkdf } from './crypto.js';
import { generateMessageIDV2 } from './generics.js';
const getTmpFilesDirectory = () => tmpdir();
const getImageProcessingLibrary = async () => {
    //@ts-ignore
    const [jimp, sharp] = await Promise.all([import('jimp').catch(() => { }), import('sharp').catch(() => { })]);
    if (sharp) {
        return { sharp };
    }
    if (jimp) {
        return { jimp };
    }
    throw new Boom('No image processing library available');
};
export const hkdfInfoKey = (type) => {
    const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type];
    return `WhatsApp ${hkdfInfo} Keys`;
};
export const getRawMediaUploadData = async (media, mediaType, logger) => {
    const { stream } = await getStream(media);
    logger?.debug('got stream for raw upload');
    const hasher = Crypto.createHash('sha256');
    const filePath = join(tmpdir(), mediaType + generateMessageIDV2());
    const fileWriteStream = createWriteStream(filePath);
    let fileLength = 0;
    try {
        for await (const data of stream) {
            fileLength += data.length;
            hasher.update(data);
            if (!fileWriteStream.write(data)) {
                await once(fileWriteStream, 'drain');
            }
        }
        fileWriteStream.end();
        await once(fileWriteStream, 'finish');
        stream.destroy();
        const fileSha256 = hasher.digest();
        logger?.debug('hashed data for raw upload');
        return {
            filePath: filePath,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        fileWriteStream.destroy();
        stream.destroy();
        try {
            await fs.unlink(filePath);
        }
        catch {
        }
        throw error;
    }
};
export async function getMediaKeys(buffer, mediaType) {
    if (!buffer) {
        throw new Boom('Cannot derive from empty media key');
    }
    if (typeof buffer === 'string') {
        buffer = Buffer.from(buffer.replace('data:;base64,', ''), 'base64');
    }
    if (buffer.length === 0) {
        throw new Boom('Cannot derive from empty media key');
    }
    const expandedMediaKey = hkdf(buffer, 112, { info: hkdfInfoKey(mediaType) });
    return {
        iv: expandedMediaKey.slice(0, 16),
        cipherKey: expandedMediaKey.slice(16, 48),
        macKey: expandedMediaKey.slice(48, 80)
    };
}
const extractVideoThumb = async (path, destPath, time, size) => new Promise((resolve, reject) => {
    const cmd = `ffmpeg -nostdin -protocol_whitelist file -format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,flv,mpeg,mpegts,mpegvideo,m4v,h264,hevc,ogg,gif,dv,mxf,rm,wtv -ss ${time} -i ${path} -y -vf scale=${size.width}:-1 -vframes 1 -f image2 ${destPath}`;
    exec(cmd, { timeout: 60000, killSignal: 'SIGKILL' }, err => {
        if (err) {
            reject(err);
        }
        else {
            resolve();
        }
    });
});
export const extractImageThumb = async (bufferOrFilePath, width = 32) => {
    if (bufferOrFilePath instanceof Readable) {
        bufferOrFilePath = await toBuffer(bufferOrFilePath);
    }
    const lib = await getImageProcessingLibrary();
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        const img = lib.sharp.default(bufferOrFilePath);
        const dimensions = await img.metadata();
        const buffer = await img.resize(width).jpeg({ quality: 50 }).toBuffer();
        return {
            buffer,
            original: {
                width: dimensions.width,
                height: dimensions.height
            }
        };
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'object') {
        const jimp = await lib.jimp.Jimp.read(bufferOrFilePath);
        const dimensions = {
            width: jimp.width,
            height: jimp.height
        };
        const buffer = await jimp
            .resize({ w: width, mode: lib.jimp.ResizeStrategy.BILINEAR })
            .getBuffer('image/jpeg', { quality: 50 });
        return {
            buffer,
            original: dimensions
        };
    }
    else {
        throw new Boom('No image processing library available');
    }
};
export const encodeBase64EncodedStringForUpload = (b64) => encodeURIComponent(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/\=+$/, ''));
export const generateProfilePicture = async (mediaUpload, options) => {
    let buffer;
    if (Buffer.isBuffer(mediaUpload)) {
        buffer = mediaUpload;
    }
    else {
        const { stream } = await getStream(mediaUpload);
        buffer = await toBuffer(stream);
    }
    if (options?.full) {
        const MAX_SIDE = 640;
        const quality = options.quality ?? 92;
        const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const lib = await getImageProcessingLibrary();
        if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
            const meta = await lib.sharp.default(buffer).metadata();
            const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
            if (isJpeg && longest <= MAX_SIDE) {
                return { img: buffer };
            }
            let pipeline = lib.sharp.default(buffer);
            if (longest > MAX_SIDE) {
                pipeline = pipeline.resize(MAX_SIDE, MAX_SIDE, { fit: 'inside' });
            }
            return { img: await pipeline.jpeg({ quality }).toBuffer() };
        }
        else if ('jimp' in lib) {
            const mod = lib.jimp;
            const Jimp = mod?.default ?? mod;
            if (typeof Jimp?.read !== 'function') {
                throw new Boom('No image processing library available');
            }
            const image = await Jimp.read(buffer);
            const longest = Math.max(image.bitmap.width, image.bitmap.height);
            if (isJpeg && longest <= MAX_SIDE) {
                return { img: buffer };
            }
            if (longest > MAX_SIDE) {
                if (image.bitmap.width >= image.bitmap.height) {
                    image.resize(MAX_SIDE, Jimp.AUTO);
                }
                else {
                    image.resize(Jimp.AUTO, MAX_SIDE);
                }
            }
            image.quality(quality);
            return { img: await image.getBufferAsync(Jimp.MIME_JPEG) };
        }
        else {
            throw new Boom('No image processing library available');
        }
    }
    const { width: w = 640, height: h = 640 } = options || {};
    const lib = await getImageProcessingLibrary();
    let img;
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        img = lib.sharp
            .default(buffer)
            .resize(w, h, { fit: 'cover', position: 'center' })
            .jpeg({
            quality: 50
        })
            .toBuffer();
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'function') {
        const jimp = await lib.jimp.Jimp.read(buffer);
        const min = Math.min(jimp.width, jimp.height);
        const x = Math.floor((jimp.width - min) / 2);
        const y = Math.floor((jimp.height - min) / 2);
        const cropped = jimp.crop({ x, y, w: min, h: min });
        img = cropped.resize({ w, h, mode: lib.jimp.ResizeStrategy.BILINEAR }).getBuffer('image/jpeg', { quality: 50 });
    }
    else {
        throw new Boom('No image processing library available');
    }
    return {
        img: await img
    };
};
export const mediaMessageSHA256B64 = (message) => {
    const media = Object.values(message)[0];
    return media?.fileSha256 && Buffer.from(media.fileSha256).toString('base64');
};
export async function getAudioDuration(buffer) {
    const musicMetadata = await import('music-metadata');
    let metadata;
    const options = {
        duration: true
    };
    if (Buffer.isBuffer(buffer)) {
        metadata = await musicMetadata.parseBuffer(buffer, undefined, options);
    }
    else if (typeof buffer === 'string') {
        metadata = await musicMetadata.parseFile(buffer, options);
    }
    else {
        metadata = await musicMetadata.parseStream(buffer, undefined, options);
    }
    return metadata.format.duration;
}
export async function getAudioWaveform(buffer, logger) {
    try {
        // @ts-ignore
        const { default: decoder } = await import('audio-decode');
        let audioData;
        if (Buffer.isBuffer(buffer)) {
            audioData = buffer;
        }
        else if (typeof buffer === 'string') {
            const rStream = createReadStream(buffer);
            audioData = await toBuffer(rStream);
        }
        else {
            audioData = await toBuffer(buffer);
        }
        const decoded = await decoder(new Uint8Array(audioData));
        const rawData = typeof decoded?.getChannelData === 'function' ? decoded.getChannelData(0) : decoded?.channelData?.[0];
        if (!rawData?.length) {
            throw new Error('decoded audio has no channel data');
        }
        const samples = 64;
        const blockSize = Math.floor(rawData.length / samples);
        const filteredData = [];
        if (blockSize === 0) {
            for (let i = 0; i < samples; i++) {
                filteredData.push(Math.abs(rawData[Math.floor((i * rawData.length) / samples)]));
            }
        }
        else {
            for (let i = 0; i < samples; i++) {
                const blockStart = blockSize * i;
                let sum = 0;
                for (let j = 0; j < blockSize; j++) {
                    sum = sum + Math.abs(rawData[blockStart + j]);
                }
                filteredData.push(sum / blockSize);
            }
        }
        const multiplier = Math.pow(Math.max(...filteredData), -1);
        const normalizedData = filteredData.map(n => n * multiplier);
        const waveform = new Uint8Array(normalizedData.map(n => Math.floor(100 * n)));
        return waveform;
    }
    catch (e) {
        logger?.debug('Failed to generate waveform: ' + e);
    }
}
export const toReadable = (buffer) => {
    const readable = new Readable({ read: () => { } });
    readable.push(buffer);
    readable.push(null);
    return readable;
};
export const toBuffer = async (stream) => {
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    stream.destroy();
    return Buffer.concat(chunks);
};
export const getStream = async (item, opts) => {
    if (Buffer.isBuffer(item)) {
        return { stream: toReadable(item), type: 'buffer' };
    }
    if ('stream' in item) {
        return { stream: item.stream, type: 'readable' };
    }
    const urlStr = item.url.toString();
    if (urlStr.startsWith('data:')) {
        const buffer = Buffer.from(urlStr.split(',')[1], 'base64');
        return { stream: toReadable(buffer), type: 'buffer' };
    }
    if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
        return { stream: await getHttpStream(item.url, opts), type: 'remote' };
    }
    return { stream: createReadStream(item.url), type: 'file' };
};
/**
 * Whether a WebP buffer is animated: RIFF + WEBP + VP8X chunks with the animation bit set.
 * Only the 21-byte header is read; URL and stream inputs are not inspected, so callers
 * must set `isAnimated` themselves for those.
 */
export const isAnimatedWebp = (buffer) => {
    if (buffer.length < 21) {
        return false;
    }
    return (buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP' &&
        buffer.toString('ascii', 12, 16) === 'VP8X' &&
        (buffer[20] & 0x02) !== 0);
};
export async function generateThumbnail(file, mediaType, options) {
    let thumbnail;
    let originalImageDimensions;
    if (mediaType === 'image') {
        const { buffer, original } = await extractImageThumb(file);
        thumbnail = buffer.toString('base64');
        if (original.width && original.height) {
            originalImageDimensions = {
                width: original.width,
                height: original.height
            };
        }
    }
    else if (mediaType === 'video') {
        const imgFilename = join(getTmpFilesDirectory(), generateMessageIDV2() + '.jpg');
        try {
            await extractVideoThumb(file, imgFilename, '00:00:00', { width: 32, height: 32 });
            const buff = await fs.readFile(imgFilename);
            thumbnail = buff.toString('base64');
            await fs.unlink(imgFilename);
        }
        catch (err) {
            options.logger?.debug('could not generate video thumb: ' + err);
        }
    }
    return {
        thumbnail,
        originalImageDimensions
    };
}
const MAX_MEDIA_REDIRECTS = 5;
/** lists the boxes between start & end of an MP4/MOV file; start & end of each box exclude its header */
const readMp4Boxes = async (file, start, end) => {
    const boxes = [];
    const header = Buffer.alloc(16);
    let offset = start;
    while (offset + 8 <= end) {
        const { bytesRead } = await file.read(header, 0, header.length, offset);
        if (bytesRead < 8) {
            break;
        }
        let size = header.readUInt32BE(0);
        let headerSize = 8;
        if (size === 1) {
            if (bytesRead < 16) {
                break;
            }
            size = Number(header.readBigUInt64BE(8));
            headerSize = 16;
        }
        else if (size === 0) {
            // a size of 0 means the box runs to the end of its parent
            size = end - offset;
        }
        if (size < headerSize || offset + size > end) {
            break;
        }
        boxes.push({ type: header.toString('latin1', 4, 8), start: offset + headerSize, end: offset + size });
        offset += size;
    }
    return boxes;
};
const readMp4BoxData = async (file, box, length) => {
    const data = Buffer.alloc(Math.min(length, box.end - box.start));
    const { bytesRead } = await file.read(data, 0, data.length, box.start);
    return data.subarray(0, bytesRead);
};
/**
 * Reads the duration & display size of an MP4/MOV video from its `moov` box,
 * without loading the file into memory or needing ffmpeg.
 * Returns undefined if the file is not an MP4/MOV or carries neither value.
 */
export async function getVideoMetadata(filePath) {
    const file = await fs.open(filePath, 'r');
    try {
        const { size } = await file.stat();
        const moov = (await readMp4Boxes(file, 0, size)).find(box => box.type === 'moov');
        if (!moov) {
            return undefined;
        }
        const moovChildren = await readMp4Boxes(file, moov.start, moov.end);
        const metadata = {};
        const mvhd = moovChildren.find(box => box.type === 'mvhd');
        if (mvhd) {
            const data = await readMp4BoxData(file, mvhd, 32);
            const isV1 = data[0] === 1;
            if (data.length >= (isV1 ? 32 : 20)) {
                const timescale = data.readUInt32BE(isV1 ? 20 : 12);
                const duration = isV1 ? data.readBigUInt64BE(24) : BigInt(data.readUInt32BE(16));
                // fragmented MP4s leave the duration at 0, and all 1s means "unknown"
                const unknownDuration = isV1 ? 0xffffffffffffffffn : 0xffffffffn;
                if (timescale > 0 && duration > 0n && duration !== unknownDuration) {
                    metadata.seconds = Math.max(1, Math.round(Number(duration) / timescale));
                }
            }
        }
        for (const trak of moovChildren.filter(box => box.type === 'trak')) {
            const trakChildren = await readMp4Boxes(file, trak.start, trak.end);
            const mdia = trakChildren.find(box => box.type === 'mdia');
            const hdlr = mdia && (await readMp4Boxes(file, mdia.start, mdia.end)).find(box => box.type === 'hdlr');
            const tkhd = trakChildren.find(box => box.type === 'tkhd');
            if (!hdlr || !tkhd) {
                continue;
            }
            const handlerType = (await readMp4BoxData(file, hdlr, 12)).toString('latin1', 8, 12);
            if (handlerType !== 'vide') {
                continue;
            }
            const data = await readMp4BoxData(file, tkhd, 96);
            const matrixOffset = data[0] === 1 ? 52 : 40;
            if (data.length < matrixOffset + 44) {
                continue;
            }
            // width & height follow the 3x3 matrix, as 16.16 fixed point
            const width = Math.round(data.readUInt32BE(matrixOffset + 36) / 0x10000);
            const height = Math.round(data.readUInt32BE(matrixOffset + 40) / 0x10000);
            if (!width || !height) {
                continue;
            }
            // phones record portrait video as landscape plus a 90/270 degree rotation matrix,
            // which zeroes the matrix's a & d entries; the display size is then the stored one swapped
            const isRotated = data.readInt32BE(matrixOffset) === 0 && data.readInt32BE(matrixOffset + 16) === 0;
            metadata.width = isRotated ? height : width;
            metadata.height = isRotated ? width : height;
            break;
        }
        return metadata.seconds || metadata.width ? metadata : undefined;
    }
    finally {
        await file.close();
    }
}
export const getHttpStream = async (url, options = {}) => {
    const { isAllowedRedirect } = options;
    let current = new URL(url.toString());
    const initialOrigin = current.origin;
    let response;
    for (let redirects = 0;; redirects++) {
        const headers = new Headers(options.headers);
        if (current.origin !== initialOrigin) {
            // credentials are for the original host only
            headers.delete('authorization');
            headers.delete('cookie');
            headers.delete('proxy-authorization');
        }
        response = await fetch(current.toString(), {
            dispatcher: options.dispatcher,
            method: 'GET',
            headers,
            signal: options.signal,
            redirect: isAllowedRedirect ? 'manual' : 'follow'
        });
        const location = response.headers.get('location');
        if (!isAllowedRedirect || response.status < 300 || response.status >= 400 || !location) {
            break;
        }
        await response.body?.cancel();
        const next = new URL(location, current);
        if (redirects >= MAX_MEDIA_REDIRECTS || !isAllowedRedirect(next)) {
            throw new Boom('Media redirect is not allowed', { statusCode: 400, data: { url: next.host } });
        }
        current = next;
    }
    if (!response.ok) {
        throw new Boom(`Failed to fetch stream from ${url}`, { statusCode: response.status, data: { url } });
    }
    // @ts-ignore Node18+ Readable.fromWeb exists
    return response.body instanceof Readable ? response.body : Readable.fromWeb(response.body);
};
export const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts, mediaKey: providedMediaKey } = {}) => {
    const { stream, type } = await getStream(media, opts);
    logger?.debug('fetched media stream');
    const mediaKey = providedMediaKey ?? Crypto.randomBytes(32);
    const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, mediaType);
    const encFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-enc');
    const encFileWriteStream = createWriteStream(encFilePath);
    let originalFileStream;
    let originalFilePath;
    if (saveOriginalFileIfRequired) {
        originalFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-original');
        originalFileStream = createWriteStream(originalFilePath, { mode: 0o600 });
    }
    const files = [encFileWriteStream, ...(originalFileStream ? [originalFileStream] : [])];
    const fileFailed = new Promise((_, reject) => files.forEach(file => file.on('error', reject)));
    fileFailed.catch(() => { });
    const writeTo = async (file, data) => {
        if (file.errored) {
            throw file.errored;
        }
        if (!file.write(data)) {
            await once(file, 'drain');
        }
    };
    let fileLength = 0;
    const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
    const hmac = Crypto.createHmac('sha256', macKey).update(iv);
    const sha256Plain = Crypto.createHash('sha256');
    const sha256Enc = Crypto.createHash('sha256');
    const onChunk = async (buff) => {
        sha256Enc.update(buff);
        hmac.update(buff);
        await writeTo(encFileWriteStream, buff);
    };
    const encryptChunks = async () => {
        for await (const data of stream) {
            fileLength += data.length;
            if (type === 'remote' &&
                opts?.maxContentLength &&
                fileLength > opts.maxContentLength) {
                throw new Boom(`content length exceeded when encrypting "${type}"`, {
                    data: { media, type }
                });
            }
            if (originalFileStream) {
                await writeTo(originalFileStream, data);
            }
            sha256Plain.update(data);
            await onChunk(aes.update(data));
        }
    };
    try {
        await Promise.race([encryptChunks(), fileFailed]);
        await onChunk(aes.final());
        const mac = hmac.digest().slice(0, 10);
        sha256Enc.update(mac);
        const fileSha256 = sha256Plain.digest();
        const fileEncSha256 = sha256Enc.digest();
        encFileWriteStream.write(mac);
        files.forEach(file => file.end());
        stream.destroy();
        await Promise.all(files.map(file => finished(file)));
        logger?.debug('encrypted data successfully');
        return {
            mediaKey,
            originalFilePath,
            encFilePath,
            mac,
            fileEncSha256,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        files.forEach(file => file.destroy());
        aes.destroy();
        hmac.destroy();
        sha256Plain.destroy();
        sha256Enc.destroy();
        stream.destroy();
        await Promise.all(files.map(file => file.closed || once(file, 'close').catch(() => { })));
        await Promise.all([encFilePath, originalFilePath].map(path => path && fs.unlink(path).catch(err => logger?.error({ err }, 'failed deleting tmp files'))));
        throw error;
    }
};
const DEF_HOST = 'mmg.whatsapp.net';
const AES_CHUNK_SIZE = 16;
const toSmallestChunkSize = (num) => {
    return Math.floor(num / AES_CHUNK_SIZE) * AES_CHUNK_SIZE;
};
const invalidMediaUrl = (message) => new Boom(message, { statusCode: 400 });
export const getUrlFromDirectPath = (directPath, host = DEF_HOST) => {
    // directPath comes from the message. It must be a path, or it could change the
    // host the request goes to (for example "@attacker.example/x" or ".attacker.example/x").
    if (typeof directPath !== 'string' || !directPath.startsWith('/') || directPath.startsWith('//')) {
        throw invalidMediaUrl('Invalid media directPath');
    }
    const url = `https://${host}${directPath}`;
    let parsed;
    let expectedHost;
    try {
        parsed = new URL(url);
        expectedHost = new URL(`https://${host}`).host;
    }
    catch {
        throw invalidMediaUrl('Invalid media URL');
    }
    if (parsed.protocol !== 'https:' || parsed.host !== expectedHost) {
        throw invalidMediaUrl('Invalid media URL');
    }
    return url;
};
// Some media messages (stickers, voice notes, images) carry a `url` on `a.whatsapp.net`,
// which doesn't resolve. Their `directPath` is valid, so it must go to the default host.
const PLACEHOLDER_MEDIA_HOST = 'a.whatsapp.net';
const MEDIA_HOST_DOMAIN = 'whatsapp.net';
/** Whether a host may serve WhatsApp media. Only WhatsApp's own domain is accepted. */
export const isWhatsAppMediaHost = (host) => {
    const hostname = host.toLowerCase();
    return hostname !== PLACEHOLDER_MEDIA_HOST && hostname.endsWith(`.${MEDIA_HOST_DOMAIN}`);
};
/**
 * Parses a media URL carried by a message and returns it only if it is an https URL
 * on a WhatsApp media host, with no port and no credentials.
 * Message content is controlled by the sender, so anything else is ignored.
 */
const parseTrustedMediaUrl = (url) => {
    if (!url)
        return undefined;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' ||
            parsed.port ||
            parsed.username ||
            parsed.password ||
            !isWhatsAppMediaHost(parsed.hostname)) {
            return undefined;
        }
        return parsed;
    }
    catch {
        return undefined;
    }
};
export const downloadContentFromMessage = async ({ mediaKey, directPath, url }, type, opts = {}) => {
    // Host: explicit opt > WhatsApp media host parsed from `url` > DEF_HOST.
    // `url` and `directPath` come from the sender, so neither may pick an arbitrary host.
    const trustedUrl = parseTrustedMediaUrl(url);
    let downloadUrl;
    if (directPath) {
        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host);
    }
    else if (url) {
        if (!trustedUrl) {
            throw invalidMediaUrl('Media URL is not on a WhatsApp media host');
        }
        downloadUrl = trustedUrl.toString();
    }
    if (!downloadUrl) {
        throw invalidMediaUrl('No valid media URL or directPath present in message');
    }
    const keys = await getMediaKeys(mediaKey, type);
    return downloadEncryptedContent(downloadUrl, keys, opts);
};
/** WhatsApp media ends with the first 10 bytes of HMAC-SHA256(macKey, iv || ciphertext) */
const MEDIA_MAC_LENGTH = 10;
/**
 * Decrypts and downloads an AES256-CBC encrypted file given the keys.
 *
 * The file is the ciphertext followed by a 10 byte MAC.
 *
 * When the whole file is downloaded and `macKey` is given, the MAC is checked and the
 * stream errors if it does not match. Decrypted bytes are streamed as they arrive, so
 * a consumer reading the stream must treat its data as untrusted until the stream ends
 * without an error. Range downloads (`startByte`/`endByte`) cannot check the MAC.
 */
export const downloadEncryptedContent = async (downloadUrl, { cipherKey, iv, macKey }, { startByte, endByte, options } = {}) => {
    let bytesFetched = 0;
    let startChunk = 0;
    let firstBlockIsIV = false;
    if (startByte) {
        const chunk = toSmallestChunkSize(startByte || 0);
        if (chunk) {
            startChunk = chunk - AES_CHUNK_SIZE;
            bytesFetched = chunk;
            firstBlockIsIV = true;
        }
    }
    const endChunk = endByte ? toSmallestChunkSize(endByte || 0) + AES_CHUNK_SIZE : undefined;
    const headers = new Headers(options?.headers);
    headers.set('Origin', DEFAULT_ORIGIN);
    if (startChunk || endChunk) {
        headers.set('Range', `bytes=${startChunk}-${endChunk ?? ''}`);
    }
    // download the message. Redirects must stay on the same host or a WhatsApp media
    // host, so a redirect can't take the download somewhere the URL check refused.
    const initialHost = new URL(downloadUrl).host;
    const fetched = await getHttpStream(downloadUrl, {
        ...(options || {}),
        headers,
        isAllowedRedirect: next => next.protocol === 'https:' &&
            !next.username &&
            !next.password &&
            (next.host === initialHost || (!next.port && isWhatsAppMediaHost(next.hostname)))
    });
    let remainingBytes = Buffer.from([]);
    let aes;
    const isPartial = Boolean(startByte || endByte || headers.has('range'));
    const hmac = !isPartial && macKey ? Crypto.createHmac('sha256', macKey).update(iv) : undefined;
    const pushBytes = (bytes, push) => {
        if (startByte || endByte) {
            const start = bytesFetched >= startByte ? undefined : Math.max(startByte - bytesFetched, 0);
            const end = bytesFetched + bytes.length < endByte ? undefined : Math.max(endByte - bytesFetched, 0);
            push(bytes.slice(start, end));
            bytesFetched += bytes.length;
        }
        else {
            push(bytes);
        }
    };
    const output = new Transform({
        transform(chunk, _, callback) {
            let data = remainingBytes.length ? Buffer.concat([remainingBytes, chunk]) : chunk;
            // when checking the MAC, hold back the last bytes: they may be the MAC itself
            const reserved = hmac ? MEDIA_MAC_LENGTH : 0;
            const decryptLength = toSmallestChunkSize(Math.max(data.length - reserved, 0));
            remainingBytes = data.slice(decryptLength);
            data = data.slice(0, decryptLength);
            hmac?.update(data);
            if (!aes) {
                let ivValue = iv;
                if (firstBlockIsIV) {
                    ivValue = data.slice(0, AES_CHUNK_SIZE);
                    data = data.slice(AES_CHUNK_SIZE);
                }
                aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, ivValue);
                if (endByte) {
                    aes.setAutoPadding(false);
                }
            }
            try {
                pushBytes(aes.update(data), b => this.push(b));
                callback();
            }
            catch (error) {
                callback(error);
            }
        },
        final(callback) {
            try {
                if (hmac) {
                    if (remainingBytes.length !== MEDIA_MAC_LENGTH) {
                        throw new Boom('Media file is truncated or malformed', { statusCode: 400 });
                    }
                    const expectedMac = hmac.digest().subarray(0, MEDIA_MAC_LENGTH);
                    if (!Crypto.timingSafeEqual(expectedMac, remainingBytes)) {
                        throw new Boom('Media MAC mismatch', { statusCode: 400 });
                    }
                }
                if (!aes) {
                    throw new Boom('Media file is empty', { statusCode: 400 });
                }
                pushBytes(aes.final(), b => this.push(b));
                callback();
            }
            catch (error) {
                callback(error);
            }
        }
    });
    pipeline(fetched, output, () => { });
    return output;
};
export function extensionForMediaMessage(message) {
    const getExtension = (mimetype) => mimetype.split(';')[0]?.split('/')[1];
    const type = Object.keys(message)[0];
    let extension;
    if (type === 'locationMessage' || type === 'liveLocationMessage' || type === 'productMessage') {
        extension = '.jpeg';
    }
    else {
        const messageContent = message[type];
        extension = getExtension(messageContent.mimetype);
    }
    return extension;
}
const isNodeRuntime = () => {
    return (typeof process !== 'undefined' &&
        process.versions?.node !== null &&
        typeof process.versions.bun === 'undefined' &&
        typeof globalThis.Deno === 'undefined');
};
export const uploadWithNodeHttp = async ({ url, filePath, headers, timeoutMs = 60000, agent }, redirectCount = 0) => {
    if (redirectCount > 5) {
        throw new Error('Too many redirects');
    }
    const parsedUrl = new URL(url);
    const httpModule = parsedUrl.protocol === 'https:' ? await import('https') : await import('http');
    const fileStats = await fs.stat(filePath);
    const fileSize = fileStats.size;
    return new Promise((resolve, reject) => {
        let stream;
        const req = httpModule.request({
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            headers: {
                ...headers,
                'Content-Length': fileSize
            },
            agent,
            timeout: timeoutMs
        }, res => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                const newUrl = new URL(res.headers.location, url).toString();
                resolve(uploadWithNodeHttp({
                    url: newUrl,
                    filePath,
                    headers,
                    timeoutMs,
                    agent
                }, redirectCount + 1));
                return;
            }
            let body = '';
            res.on('data', chunk => (body += chunk));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                }
                catch {
                    resolve(undefined);
                }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => {
            stream?.destroy();
            req.destroy();
            reject(new Error('Upload timeout'));
        });
        stream = createReadStream(filePath);
        stream.pipe(req);
        stream.on('error', err => {
            req.destroy();
            reject(err);
        });
    });
};
const uploadWithFetch = async ({ url, filePath, headers, timeoutMs, agent }) => {
    const nodeStream = createReadStream(filePath);
    const webStream = Readable.toWeb(nodeStream);
    const response = await fetch(url, {
        dispatcher: agent,
        method: 'POST',
        body: webStream,
        headers,
        duplex: 'half',
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
    });
    try {
        return (await response.json());
    }
    catch {
        return undefined;
    }
};
const uploadMedia = async (params, logger) => {
    if (isNodeRuntime()) {
        logger?.debug('Using Node.js https module for upload (avoids undici buffering bug)');
        return uploadWithNodeHttp(params);
    }
    else {
        logger?.debug('Using web-standard Fetch API for upload');
        return uploadWithFetch(params);
    }
};
export const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {
    return async (filePath, { mediaType, fileEncSha256B64, timeoutMs, newsletter }) => {
        let uploadInfo = await refreshMediaConn(false);
        let urls;
        const hosts = [...customUploadHosts, ...uploadInfo.hosts];
        fileEncSha256B64 = encodeBase64EncodedStringForUpload(fileEncSha256B64);
        const mediaId = mediaType === 'biz-cover-photo' ? `&media_id=${Crypto.randomInt(0, 281474976710655)}` : '';
        const requestHeaders = new Headers(options?.headers);
        requestHeaders.set('Content-Type', 'application/octet-stream');
        requestHeaders.set('Origin', DEFAULT_ORIGIN);
        requestHeaders.delete('Content-Length');
        const headers = {};
        requestHeaders.forEach((value, name) => {
            headers[name] = value;
        });
        for (const [hostIndex, { hostname }] of hosts.entries()) {
            logger.debug(`uploading to "${hostname}"`);
            const auth = encodeURIComponent(uploadInfo.auth);
            const mediaPath = (newsletter ? NEWSLETTER_MEDIA_PATH_MAP[mediaType] : undefined) || MEDIA_PATH_MAP[mediaType];
            let url = `https://${hostname}${mediaPath}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}${mediaId}`;
            if (newsletter) {
                url += '&server_thumb_gen=1';
                if (mediaType === 'video' || mediaType === 'gif' || mediaType === 'ptv') {
                    url += '&server_transcode=1';
                }
            }
            let result;
            try {
                result = await uploadMedia({
                    url,
                    filePath,
                    headers,
                    timeoutMs,
                    agent: fetchAgent
                }, logger);
                if (result?.url || result?.direct_path) {
                    urls = {
                        mediaUrl: result.url || result.direct_path,
                        directPath: result.direct_path,
                        meta_hmac: result.meta_hmac,
                        fbid: result.fbid,
                        ts: result.ts,
                        ...(typeof result.handle === 'string' && result.handle ? { handle: result.handle } : {}),
                        thumbnailDirectPath: result.thumbnail_info?.thumbnail_direct_path,
                        thumbnailSha256: result.thumbnail_info?.thumbnail_sha256
                    };
                    break;
                }
                else {
                    uploadInfo = await refreshMediaConn(true);
                    throw new Error(`upload failed, reason: ${JSON.stringify(result)}`);
                }
            }
            catch (error) {
                const isLast = hostIndex === hosts.length - 1;
                logger.warn({ trace: error?.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);
            }
        }
        if (!urls) {
            throw new Boom('Media upload failed on all hosts', { statusCode: 500 });
        }
        return urls;
    };
};
const getMediaRetryKey = (mediaKey) => {
    return hkdf(mediaKey, 32, { info: 'WhatsApp Media Retry Notification' });
};
export const encryptMediaRetryRequest = (key, mediaKey, meId) => {
    const recp = { stanzaId: key.id };
    const recpBuffer = proto.ServerErrorReceipt.encode(recp).finish();
    const iv = Crypto.randomBytes(12);
    const retryKey = getMediaRetryKey(mediaKey);
    const ciphertext = aesEncryptGCM(recpBuffer, retryKey, iv, Buffer.from(key.id));
    const req = {
        tag: 'receipt',
        attrs: {
            id: key.id,
            to: jidNormalizedUser(meId),
            type: 'server-error'
        },
        content: [
            {
                tag: 'encrypt',
                attrs: {},
                content: [
                    { tag: 'enc_p', attrs: {}, content: ciphertext },
                    { tag: 'enc_iv', attrs: {}, content: iv }
                ]
            },
            {
                tag: 'rmr',
                attrs: {
                    jid: key.remoteJid,
                    from_me: (!!key.fromMe).toString(),
                    // @ts-ignore
                    participant: key.participant || undefined
                }
            }
        ]
    };
    return req;
};
export const decodeMediaRetryNode = (node) => {
    const rmrNode = getBinaryNodeChild(node, 'rmr');
    const event = {
        key: {
            id: node.attrs.id,
            remoteJid: rmrNode.attrs.jid,
            fromMe: rmrNode.attrs.from_me === 'true',
            participant: rmrNode.attrs.participant
        }
    };
    const errorNode = getBinaryNodeChild(node, 'error');
    if (errorNode) {
        const errorCode = +errorNode.attrs.code;
        event.error = new Boom(`Failed to re-upload media (${errorCode})`, {
            data: errorNode.attrs,
            statusCode: getStatusCodeForMediaRetry(errorCode)
        });
    }
    else {
        const encryptedInfoNode = getBinaryNodeChild(node, 'encrypt');
        const ciphertext = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_p');
        const iv = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_iv');
        if (ciphertext && iv) {
            event.media = { ciphertext, iv };
        }
        else {
            event.error = new Boom('Failed to re-upload media (missing ciphertext)', { statusCode: 404 });
        }
    }
    return event;
};
export const decryptMediaRetryData = ({ ciphertext, iv }, mediaKey, msgId) => {
    const retryKey = getMediaRetryKey(mediaKey);
    const plaintext = aesDecryptGCM(ciphertext, retryKey, iv, Buffer.from(msgId));
    return proto.MediaRetryNotification.decode(plaintext);
};
export const getStatusCodeForMediaRetry = (code) => MEDIA_RETRY_STATUS_MAP[code];
const MEDIA_RETRY_STATUS_MAP = {
    [proto.MediaRetryNotification.ResultType.SUCCESS]: 200,
    [proto.MediaRetryNotification.ResultType.DECRYPTION_ERROR]: 412,
    [proto.MediaRetryNotification.ResultType.NOT_FOUND]: 404,
    [proto.MediaRetryNotification.ResultType.GENERAL_ERROR]: 418
};
//# sourceMappingURL=messages-media.js.map