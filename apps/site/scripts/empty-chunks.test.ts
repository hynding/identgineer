import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isEmptyChunk, removeEmptyChunks, withoutEmptyChunks } from "./empty-chunks";

const ENTRY = "site.esm.js";

/** The entry of a build shaped like Stencil's with no global script, and the chunk it awaits. */
const STENCIL_BUILD: ReadonlyMap<string, string> = new Map([
  [
    ENTRY,
    'import{p as e,b as a}from"./p-CORECORE.js";import{g as i}from"./p-EMPTYEMP.js";e().then((async e=>(await i(),a([]))));',
  ],
  ["p-CORECORE.js", "export const p=()=>Promise.resolve(),b=()=>{};"],
  ["p-EMPTYEMP.js", "const o=()=>{};export{o as g}"],
  ["p-LAZYLAZY.entry.js", 'import{h}from"./p-CORECORE.js";export const x=()=>h;'],
]);

describe("the empty chunks of a client build", () => {
  it("takes out a chunk that exports a function doing nothing, and declares that function in the entry instead", () => {
    const build = withoutEmptyChunks(STENCIL_BUILD, ENTRY);
    expect([...build.keys()]).toEqual([ENTRY, "p-CORECORE.js", "p-LAZYLAZY.entry.js"]);
    expect(build.get(ENTRY)).toBe(
      'import{p as e,b as a}from"./p-CORECORE.js";const i=()=>{};e().then((async e=>(await i(),a([]))));',
    );
    expect(build.get("p-LAZYLAZY.entry.js")).toBe(STENCIL_BUILD.get("p-LAZYLAZY.entry.js"));
  });

  it("declares the function by the name the entry gives it, whatever the chunk calls it", () => {
    const build = withoutEmptyChunks(
      new Map([
        [ENTRY, 'import{globalScripts as run}from"./p-EMPTYEMP.js";await run();'],
        ["p-EMPTYEMP.js", "const t=()=>{};export{t as globalScripts};\n"],
      ]),
      ENTRY,
    );
    expect(build).toEqual(new Map([[ENTRY, "const run=()=>{};await run();"]]));
  });

  it("leaves a build with no empty chunk as it is, as a second pass finds it", () => {
    const once = withoutEmptyChunks(STENCIL_BUILD, ENTRY);
    expect(withoutEmptyChunks(once, ENTRY)).toEqual(once);
  });

  it("keeps a chunk whose function does something, or that exports anything else", () => {
    expect(isEmptyChunk("const o=()=>{};export{o as g}")).toBe(true);
    expect(isEmptyChunk("const o=()=>{a()};export{o as g}")).toBe(false);
    expect(isEmptyChunk("const o=()=>{};export{o as g};realCode()")).toBe(false);
    expect(isEmptyChunk("const o=()=>{};export{o as g,p as q}")).toBe(false);
    expect(isEmptyChunk("const o=()=>{},p=1;export{o as g}")).toBe(false);
    expect(isEmptyChunk('import"./p-SIDEEFFE.js";const o=()=>{};export{o as g}')).toBe(false);
  });

  it("takes no longer word that holds an empty chunk's name for the name", () => {
    const build = new Map([
      ...STENCIL_BUILD,
      ["p-LAZYLAZY.entry.js", 'export const x=["stop-EMPTYEMP.js","p-EMPTYEMPS"];'],
    ]);
    expect(withoutEmptyChunks(build, ENTRY).has("p-EMPTYEMP.js")).toBe(false);
  });

  it("refuses a build that names an empty chunk anywhere but in the entry's one import of it", () => {
    const named = (name: string, content: string): Map<string, string> =>
      new Map([...STENCIL_BUILD, [name, content]]);
    expect(() =>
      withoutEmptyChunks(
        named("p-LAZYLAZY.entry.js", 'import{g}from"./p-EMPTYEMP.js";export const x=g;'),
        ENTRY,
      ),
    ).toThrow(/p-LAZYLAZY\.entry\.js names p-EMPTYEMP\.js/);
    expect(() =>
      withoutEmptyChunks(
        named(ENTRY, 'export{g}from"./p-EMPTYEMP.js";import("./p-EMPTYEMP.js");'),
        ENTRY,
      ),
    ).toThrow(/site\.esm\.js names p-EMPTYEMP\.js/);
    expect(() =>
      withoutEmptyChunks(
        named(
          ENTRY,
          'import{g as i}from"./p-EMPTYEMP.js";import("./p-EMPTYEMP.js").then(()=>i());',
        ),
        ENTRY,
      ),
    ).toThrow(/site\.esm\.js names p-EMPTYEMP\.js/);
  });
});

describe("taking the empty chunks out of a built folder", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it("removes the empty chunk's file and rewrites the entry", () => {
    const folder = mkdtempSync(join(tmpdir(), "idg-empty-chunks-"));
    folders.push(folder);
    for (const [name, content] of STENCIL_BUILD) writeFileSync(join(folder, name), content);
    removeEmptyChunks(folder, ENTRY);
    expect(readdirSync(folder).sort()).toEqual(["p-CORECORE.js", "p-LAZYLAZY.entry.js", ENTRY]);
    expect(readFileSync(join(folder, ENTRY), "utf8")).toContain("const i=()=>{};");
  });
});
