import { createServer } from "node:net";

/** A mail server that keeps what it is given, so tests can read the emails. */
export async function mailCatcher(port = 0) {
  const mails = [];
  const server = createServer((socket) => {
    let data = null;
    let buffer = "";
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf("\r\n")) >= 0; ) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line === ".") {
            mails.push(data.replace(/=\n/g, "").replace(/=3D/g, "="));
            data = null;
            socket.write("250 ok\r\n");
          } else data += `${line}\n`;
        } else if (/^DATA/i.test(line)) {
          data = "";
          socket.write("354 go\r\n");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return {
    mails,
    url: `smtp://127.0.0.1:${server.address().port}`,
    /** Waits for the next email to this address. */
    async to(address, ms = 3000) {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
        const i = mails.findIndex((m) => new RegExp(`^To: .*${address.replace(/[.+]/g, "\\$&")}`, "im").test(m));
        if (i >= 0) return mails.splice(i, 1)[0];
      }
      return null;
    },
    close: () => new Promise((done) => server.close(done)),
  };
}
