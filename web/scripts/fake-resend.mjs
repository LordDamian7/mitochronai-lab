// A stand-in for Resend on this computer, for checking Gaya by email without an account. Nothing leaves the machine.
//   node scripts/fake-resend.mjs            (listens on 127.0.0.1:3901)
// It serves the emails that scripts/send-test-email.mjs registers, and prints every "sent" reply instead of sending it.
import http from "node:http";

const PORT = Number(process.env.FAKE_RESEND_PORT ?? 3901);
const inbox = new Map();
let sent = 0;
const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on("end", () => {
    const get = /^\/emails\/receiving\/([\w-]+)$/.exec(req.url ?? "");
    if (req.method === "PUT" && req.url?.startsWith("/_test/")) { inbox.set(req.url.slice(7), JSON.parse(body)); return json(res, 200, { ok: true }); }
    if (req.method === "GET" && get) {
      const e = inbox.get(get[1]);
      return e ? json(res, 200, { object: "email", id: get[1], ...e }) : json(res, 404, { message: "not found" });
    }
    if (req.method === "POST" && req.url === "/emails") {
      const m = JSON.parse(body);
      sent += 1;
      console.log(`\n── Reply ${sent} (not really sent) ──\nTo: ${m.to}\nFrom: ${m.from}\nSubject: ${m.subject}\nHeaders: ${JSON.stringify(m.headers)}\nIdempotency-Key: ${req.headers["idempotency-key"]}\n\n${m.text}\n`);
      return json(res, 200, { id: `fake-sent-${sent}` });
    }
    json(res, 404, { message: "not found" });
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Fake Resend on http://127.0.0.1:${PORT}`));
