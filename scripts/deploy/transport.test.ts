import { describe, expect, it } from "vitest";
import { rsyncArguments, sshArguments, type SshTarget } from "./transport.ts";

const TARGET: SshTarget = {
  host: "deploy.example.org",
  port: 2222,
  user: "deploy",
  keyFile: "/run/deploy-ssh/key",
  knownHostsFile: "/run/deploy-ssh/known_hosts",
};

const OPTIONS = [
  "-F",
  "none",
  "-i",
  "/run/deploy-ssh/key",
  "-o",
  "IdentitiesOnly=yes",
  "-o",
  "IdentityAgent=none",
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "UserKnownHostsFile=/run/deploy-ssh/known_hosts",
  "-o",
  "GlobalKnownHostsFile=/dev/null",
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=20",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
  "-p",
  "2222",
  "-l",
  "deploy",
];

describe("sshArguments", () => {
  it("checks the host's key against the known hosts only, uses the deploy key only, and asks nothing", () => {
    expect(sshArguments(TARGET, ["switch", "site", "20261216T101500Z-0123abc"])).toEqual([
      ...OPTIONS,
      "-T",
      "--",
      "deploy.example.org",
      "switch site 20261216T101500Z-0123abc",
    ]);
  });

  it("sends the command as one quoted line, as ssh would join it", () => {
    const args = sshArguments(TARGET, ["status", "a b", "$(id)"]);
    expect(args.at(-1)).toBe("status 'a b' '$(id)'");
  });

  it("refuses a host or a file it would have to quote: they must be plain", () => {
    expect(() => sshArguments({ ...TARGET, host: "-oProxyCommand=x" }, ["status", "site"])).toThrow(
      /host/,
    );
    expect(() => sshArguments({ ...TARGET, keyFile: "/a b/key" }, ["status", "site"])).toThrow(
      /path/,
    );
  });
});

describe("rsyncArguments", () => {
  it("uploads the folder's contents into the release, with the same ssh, as plain files", () => {
    expect(
      rsyncArguments(TARGET, "/work/www", "site/releases/20261216T101500Z-0123abc/", "ssh"),
    ).toEqual([
      "--recursive",
      "--times",
      "--chmod=D755,F644",
      "--timeout=120",
      "-e",
      `ssh ${OPTIONS.join(" ")}`,
      "--",
      "/work/www/",
      "deploy.example.org:site/releases/20261216T101500Z-0123abc/",
    ]);
  });

  it("uploads only into a release folder", () => {
    for (const path of ["site/current/", "backend/shared/", "/etc/", "site/releases/x/"]) {
      expect(() => rsyncArguments(TARGET, "/work/www", path, "ssh")).toThrow(/release/);
    }
  });

  it("refuses an ssh command it would have to quote inside rsync's -e", () => {
    expect(() =>
      rsyncArguments(TARGET, "/work/www", "site/releases/20261216T101500Z-0123abc/", "my ssh"),
    ).toThrow(/plain/);
  });
});
