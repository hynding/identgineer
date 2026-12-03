import { createServer, type Server } from "node:http";

const UNAUTHORIZED = {
  data: null,
  error: { status: 401, name: "UnauthorizedError", message: "Missing or invalid credentials" },
};
const NOT_FOUND = {
  data: null,
  error: { status: 404, name: "NotFoundError", message: "Not Found" },
};

/**
 * A CMS that knows no visitor: it refuses the session refresh every page of the site makes as the
 * CMS does for a visitor with no session, and has nothing else. A page measured against it is a
 * signed-out visitor's, whose requests are answered at once, from the machine, so a measurement
 * never waits on a network and nothing leaves the machine. CORS is answered for the one origin the
 * site is served from (asked for at each request, as the site is served after the CMS is started), credentials included, as the CMS answers it.
 */
export function startFakeCms(siteOrigin: () => string, port = 0): Promise<Server> {
  const server = createServer((request, response) => {
    const cors: Record<string, string> =
      request.headers.origin === siteOrigin()
        ? {
            "Access-Control-Allow-Origin": siteOrigin(),
            "Access-Control-Allow-Credentials": "true",
            Vary: "Origin",
          }
        : {};
    if (request.method === "OPTIONS") {
      response
        .writeHead(204, {
          ...cors,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
          "Access-Control-Allow-Headers": String(
            request.headers["access-control-request-headers"] ?? "",
          ),
        })
        .end();
      return;
    }
    const refresh = request.method === "POST" && request.url === "/api/auth/refresh";
    response
      .writeHead(refresh ? 401 : 404, { ...cors, "Content-Type": "application/json" })
      .end(JSON.stringify(refresh ? UNAUTHORIZED : NOT_FOUND));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve(server);
    });
  });
}
