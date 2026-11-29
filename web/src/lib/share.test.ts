import assert from "node:assert/strict";
import test from "node:test";
import { downloadCommand, fileDownloadPath, isE2ELink } from "./share.ts";

test("plain files quote the url and the filename", () => {
  const cmd = downloadCommand({
    url: "https://send.to/abc/notes.txt",
    filename: "my notes.txt",
    encrypted: false,
  });
  assert.equal(cmd, "curl 'https://send.to/abc/notes.txt' -o 'my notes.txt'");
});

test("server encryption includes the password that was just set", () => {
  const cmd = downloadCommand({
    url: "https://send.to/abc/it's.txt",
    filename: "it's.txt",
    encrypted: true,
    password: "p'w",
  });
  assert.equal(
    cmd,
    "curl -H 'X-Decrypt-Password: p'\\''w' 'https://send.to/abc/it'\\''s.txt' -o 'it'\\''s.txt'"
  );
});

test("server encryption without a stored password keeps a visible placeholder", () => {
  const cmd = downloadCommand({
    url: "https://send.to/abc/a.txt",
    filename: "a.txt",
    encrypted: true,
  });
  assert.match(cmd, /X-Decrypt-Password: <password>/);
});

test("end-to-end links are not a curl decrypt header", () => {
  const url = "https://send.to/abc/a.txt#k=abc_def";
  assert.equal(isE2ELink(url), true);
  const cmd = downloadCommand({
    url,
    filename: "a.txt",
    encrypted: true,
    password: "should-not-appear",
    e2e: true,
  });
  assert.equal(cmd, `send get '${url}'`);
  assert.equal(cmd.includes("X-Decrypt-Password"), false);
  assert.equal(cmd.includes("#k="), true);
});

test("download path bypasses the html preview", () => {
  assert.equal(fileDownloadPath("tok", "my file.txt"), "/get/tok/my%20file.txt");
});
