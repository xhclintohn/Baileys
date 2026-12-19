import { jidEncode } from '../WABinary/index.js';
export const deviceCacheKey = ({ user, server }) => jidEncode(user, server === 'hosted.lid' ? 'lid' : server === 'hosted' || server === 'c.us' ? 's.whatsapp.net' : server);
export const matchesDeviceRoster = (key, devices) => Array.isArray(devices) && devices.every(device => device && deviceCacheKey(device) === key);
//# sourceMappingURL=device-cache.js.map