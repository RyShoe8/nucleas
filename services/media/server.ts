import { gateway } from './gateway';
import { RoomServiceClient } from 'livekit-server-sdk';
import { voiceConfig } from '../../src/lib/comms/voiceToken';
import { Media, projects } from './control';

const config = voiceConfig();
if (!config || !/^wss:\/\/[a-z0-9.-]+\/livekit$/i.test(config.url) || config.secret.length < 32)
  throw Error('Check LiveKit settings');
const admin = new RoomServiceClient('http://127.0.0.1:7880', config.key, config.secret, {
  requestTimeout: 3,
});
const media = new Media(config, projects(process.env.MEDIA_PROJECTS || '[]'), admin);
await admin.listRooms();
setInterval(() => void media.sweep().catch(() => console.error('Media reconciliation failed')), 5000).unref();
gateway(media, config.url).listen(8794, '127.0.0.1');
