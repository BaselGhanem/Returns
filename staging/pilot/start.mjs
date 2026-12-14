import { launchPilot } from './server.mjs';
const pilot=await launchPilot({port:Number(process.env.RETURNS_PILOT_PORT||8788)});
console.log('Returns pilot listening at '+pilot.url);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await pilot.close();process.exit(0);});
