import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export async function startMailbox(t) {
  const letters = [];
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('220 localhost SMTP fixture\r\n');
    let buffer = '';
    let recipient = '';
    let message = null;
    socket.setEncoding('utf8');
    socket.on('data', (data) => {
      buffer += data;
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n');
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message) {
          if (line === '.') {
            const text = message.join('\r\n').replace(/=\r\n/g, '');
            const match = /\/(verify-email|reset-password)#([A-Za-z0-9_-]{43})/.exec(text);
            if (match) letters.push({ email: recipient, path: match[1], token: match[2] });
            message = null;
            socket.write('250 accepted\r\n');
          } else message.push(line);
        } else if (/^RCPT TO:/i.test(line)) {
          recipient = /<([^>]+)>/.exec(line)?.[1];
          socket.write('250 accepted\r\n');
        } else if (line === 'DATA') {
          message = [];
          socket.write('354 enter mail\r\n');
        } else if (line === 'QUIT') {
          socket.end('221 bye\r\n');
        } else {
          socket.write('250 localhost\r\n');
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    port: server.address().port,
    async receive(email, path) {
      for (let i = 0; i < 80; i++) {
        const index = letters.findIndex((item) => item.email === email && item.path === path);
        if (index >= 0) return letters.splice(index, 1)[0].token;
        await delay(100);
      }
      throw new Error('Expected email did not arrive at the isolated SMTP fixture');
    }
  };
}
