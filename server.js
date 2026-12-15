// Máy chủ phòng solo cho Bóng Đá Sân 7: HTTP + WebSocket, không cần cài thư viện nào.
// Chạy: node server.js   (cổng lấy từ biến môi trường PORT, mặc định 3000)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const INDEX = path.join(__dirname, 'index.html');
const MAX_MSG = 64 * 1024;
const LAG = +process.env.LAG || 0, JIT = +process.env.JIT || 0; // chỉ dùng để thử mạng chậm, bình thường để trống
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (url === '/' || url === '/index.html') {
    return fs.readFile(INDEX, (err, data) => {
      if (err) { res.writeHead(500); return res.end('Thiếu index.html'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

// ---------- WebSocket tối giản (RFC 6455) ----------
function frame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

class Conn {
  constructor(socket) {
    this.socket = socket; this.buf = Buffer.alloc(0); this.alive = true; this.pong = true;
    this.room = null; this.role = null; this.frags = []; this.fragOp = 0;
    socket.on('data', d => this.onData(d));
    socket.on('close', () => this.close());
    socket.on('error', () => this.close());
    socket.setNoDelay(true);
  }
  send(obj) { if (this.alive) { try { this.socket.write(frame(1, Buffer.from(JSON.stringify(obj)))); } catch (e) {} } }
  sendRaw(text) { if (this.alive) { try { this.socket.write(frame(1, Buffer.from(text))); } catch (e) {} } }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    if (this.buf.length > MAX_MSG * 2) return this.kill();
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80);
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (len > MAX_MSG) return this.kill();
      if (!masked) return this.kill();
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const data = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      if (op === 8) { try { this.socket.write(frame(8, Buffer.alloc(0))); } catch (e) {} return this.kill(); }
      if (op === 9) { try { this.socket.write(frame(10, data)); } catch (e) {} continue; }
      if (op === 10) { this.pong = true; continue; }
      if (op === 1 || op === 2 || op === 0) {
        if (op !== 0) { this.frags = []; this.fragOp = op; }
        this.frags.push(data);
        if (fin) {
          const msg = Buffer.concat(this.frags); this.frags = [];
          if (this.fragOp === 1) this.onText(msg.toString('utf8'));
        }
      }
    }
  }
  onText(text) {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'r') { // chuyển tiếp cho đối thủ trong phòng
      if (!m.d || typeof m.d !== 'object' || text.length > MAX_MSG) return;
      const room = this.room && rooms.get(this.room);
      if (!room) return;
      const peer = this.role === 'host' ? room.guest : room.host;
      if (peer && peer.alive) {
        const out = text; // chuyển nguyên văn, không phân tích lại để đỡ tốn CPU
        if (LAG || JIT) { // giả lập mạng chậm và rung (vẫn giữ đúng thứ tự gói tin)
          const at = Math.max(Date.now() + LAG + Math.random() * JIT, peer._last || 0);
          peer._last = at; setTimeout(() => peer.sendRaw(out), at - Date.now());
        } else peer.sendRaw(out);
      }
      return;
    }
    if (m.t === 'create') { this.leave(); const code = newCode(); rooms.set(code, { host: this, guest: null }); this.room = code; this.role = 'host'; this.send({ t: 'created', code }); }
    else if (m.t === 'join') {
      this.leave();
      const code = String(m.code || '').toUpperCase().slice(0, 5), room = rooms.get(code);
      if (!room) return this.send({ t: 'err', m: 'Không tìm thấy phòng ' + code + '.' });
      if (room.guest) return this.send({ t: 'err', m: 'Phòng đã đủ người.' });
      room.guest = this; this.room = code; this.role = 'guest';
      room.host.send({ t: 'start', role: 'host' }); this.send({ t: 'start', role: 'guest' });
    }
    else if (m.t === 'quick') {
      this.leave();
      if (quick && quick.alive && quick !== this && !quick.room) {
        const host = quick; quick = null;
        const code = newCode(); rooms.set(code, { host, guest: this });
        host.room = code; host.role = 'host'; this.room = code; this.role = 'guest';
        host.send({ t: 'start', role: 'host' }); this.send({ t: 'start', role: 'guest' });
      } else { quick = this; this.send({ t: 'wait' }); }
    }
    else if (m.t === 'leave') this.leave();
  }
  leave() {
    if (quick === this) quick = null;
    const room = this.room && rooms.get(this.room);
    if (room) {
      const peer = this.role === 'host' ? room.guest : room.host;
      if (peer && peer.alive) {
        if (this.role === 'host' && room.guest === peer) {
          room.host = peer;
          room.guest = null;
          peer.role = 'host';
          peer.send({ t: 'host_takeover' });
        } else {
          peer.send({ t: 'left' });
          peer.room = null;
          peer.role = null;
          rooms.delete(this.room);
        }
      } else {
        rooms.delete(this.room);
      }
    }
    this.room = null; this.role = null;
  }
  kill() { try { this.socket.destroy(); } catch (e) {} this.close(); }
  close() { if (!this.alive) return; this.alive = false; this.leave(); }
}

const rooms = new Map();
let quick = null;
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = ''; for (let i = 0; i < 5; i++) c += A[crypto.randomInt(A.length)];
    if (!rooms.has(c)) return c;
  }
}

server.on('upgrade', (req, socket) => {
  const url = req.url.split('?')[0];
  const key = req.headers['sec-websocket-key'];
  if (url !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const conn = new Conn(socket);
  conns.add(conn); socket.on('close', () => conns.delete(conn));
});

const conns = new Set();
// ping định kỳ để Render không cắt kết nối rảnh, và dọn kết nối chết
setInterval(() => {
  for (const c of conns) {
    if (!c.pong) { c.kill(); continue; }
    c.pong = false;
    try { c.socket.write(frame(9, Buffer.alloc(0))); } catch (e) {}
  }
}, 25000);

server.listen(PORT, () => console.log('Bóng Đá Sân 7 online chạy ở cổng ' + PORT));
