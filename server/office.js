import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { startOfficeRoom } from './office-room.js';
import { createScorePublisher } from './office-issues.js';

const local = process.env.LOCALAPPDATA && resolve(process.env.LOCALAPPDATA, 'AimParty/QuickTunnel/cloudflared.exe');
const executable = process.env.CLOUDFLARED_PATH || (local && existsSync(local) ? local : 'cloudflared');
const root = resolve(import.meta.dirname, '..');
const results = resolve(root, 'results/office');
const publish = process.argv.includes('--github');
const room = await startOfficeRoom(resolve(root, 'dist-office'), results, {
  onTournamentComplete: publish ? createScorePublisher(results) : undefined,
});
const tunnel = spawn(executable, ['tunnel', '--url', room.origin], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

let stopping = false;
let printed = false;
console.log('กำลังเปิด Cloudflare Quick Tunnel ลิงก์เดียวสำหรับทุกรอบ กด Ctrl+C เพื่อปิด');
if (publish) console.log('เมื่อแข่งจบ ชื่อทีมและคะแนนจะถูกเผยแพร่ใน GitHub Issues ของ khanitnanj/hackathon-game');
for (const input of [tunnel.stdout, tunnel.stderr]) {
  createInterface({ input }).on('line', line => {
    const url = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s|$)/i)?.[0];
    if (url && !printed) {
      printed = true;
      console.log('ส่งลิงก์นี้ให้ทั้ง 4 ทีม ทุกคนที่มีลิงก์เข้าห้องได้');
      console.log(url + room.invitation);
      console.log('ลิงก์ Observer สำหรับจอถ่ายทอดสด ดูได้อย่างเดียว');
      console.log(url + room.observer);
    }
    if (line.includes('ERR') && !stopping) console.error(line);
  });
}

function stop() {
  stopping = true;
  tunnel.kill();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
tunnel.once('error', error => {
  console.error('เปิด cloudflared ไม่ได้ ตรวจสอบ PATH หรือ CLOUDFLARED_PATH', error.message);
  process.exitCode = 1;
});
tunnel.once('close', code => {
  room.close();
  if (!stopping && (code !== 0 || !printed)) {
    console.error('Cloudflare Tunnel หยุดทำงานแล้ว');
    process.exitCode = 1;
  }
});
