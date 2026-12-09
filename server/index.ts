import {startRoomServer} from './room_server';
const server=startRoomServer({
  port:Number(process.env.PORT??8787),
  maxRooms:Number(process.env.MAX_ACTIVE_ROOMS??40),
  aiTimeoutMs:Number(process.env.QUICK_MATCH_AI_TIMEOUT_MS??15000),
  allowedOrigins:process.env.ALLOWED_ORIGINS?.split(',').map(value=>value.trim()).filter(Boolean),
});
server.wss.on('listening',()=>console.log('FF-HUDDLE 1v1 listening',server.wss.address()));
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>void server.close());
