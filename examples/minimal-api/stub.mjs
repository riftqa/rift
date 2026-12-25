import { createServer } from "node:http";

const status = process.argv[2] ?? "ready";
createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/health") {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ status }));
}).listen(4174, "127.0.0.1", () => console.log("Listening on http://127.0.0.1:4174/health"));
