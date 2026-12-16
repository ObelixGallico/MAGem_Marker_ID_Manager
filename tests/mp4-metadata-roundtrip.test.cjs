"use strict";

/*
 * MODIFICA: 17/12/2026 - 00:25 CET
 * DESCRIZIONE: aggiunge test automatici di round-trip MP4 per Marker_ID e Folder_ID.
 * MOTIVO: verificare assegnazione iniziale, completamento del solo Folder_ID, immutabilità e integrità del sorgente.
 * AMBITO: test DEV con fixture atom MP4 sintetica; non sostituisce la prova su un MP4 video reale e riproducibile.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, "ascii"), body]);
}
function fixture() {
  const ftyp = box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isomiso2"));
  const mdat = box("mdat", Buffer.from("MAGem-test-payload"));
  const mvhd = Buffer.alloc(100);
  const creation = Math.floor(Date.UTC(2026, 11, 16, 12, 0, 0) / 1000) + 2082844800;
  mvhd.writeUInt32BE(creation, 4);
  mvhd.writeUInt32BE(creation, 8);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(10000, 16);
  mvhd.writeUInt32BE(0x00010000, 20);
  mvhd.writeUInt16BE(0x0100, 24);
  const moov = box("moov", box("mvhd", mvhd));
  return new Uint8Array(Buffer.concat([ftyp, mdat, moov]));
}
function loadModule(file) {
  const context = {
    window: {},
    TextEncoder,
    TextDecoder,
    Uint8Array,
    DataView,
    BigInt,
    Date,
    Number,
    Math,
    Set,
    Error,
    console
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  return context.window;
}
const writer = loadModule("mp4-writer.js").MAGemMP4Writer;
const reader = loadModule("mp4-reader.js").MAGemMP4Reader;
const marker = "20261217_002500_12345678-1234-4234-8234-123456789abc";
const folder = "MAGem_Folder_ID_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const folder2 = "MAGem_Folder_ID_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function writeTag(bytes, value, folderTag = false) {
  const plan = folderTag
    ? writer.prepareWriteFolder(bytes, value)
    : writer.prepareWrite(bytes, value);
  return writer.buildFile(bytes, plan);
}
function test(name, fn) {
  fn();
  process.stdout.write("PASS " + name + "\n");
}

test("video vergine: assegna entrambi gli ID e li rilegge", () => {
  const source = fixture();
  const original = Buffer.from(source);
  let output = writeTag(source, marker);
  output = writeTag(output, folder, true);
  const data = reader.read(output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength));
  assert.equal(data.magemMarkerId, marker);
  assert.equal(data.magemFolderId, folder);
  assert.equal(data.needsMigration, false);
  assert.deepEqual(Buffer.from(source), original, "il buffer sorgente deve restare invariato");
  assert.notDeepEqual(Buffer.from(output), original);
});

test("video con solo Marker_ID: aggiunge Folder_ID senza cambiare Marker_ID", () => {
  const source = writeTag(fixture(), marker);
  const before = reader.read(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength));
  assert.equal(before.magemMarkerId, marker);
  assert.equal(before.magemFolderId, null);
  const original = Buffer.from(source);
  const output = writeTag(source, folder, true);
  const after = reader.read(output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength));
  assert.equal(after.magemMarkerId, marker);
  assert.equal(after.magemFolderId, folder);
  assert.deepEqual(Buffer.from(source), original, "il buffer sorgente deve restare invariato");
});

test("entrambi gli ID già presenti: operazioni idempotenti", () => {
  let source = writeTag(fixture(), marker);
  source = writeTag(source, folder, true);
  const markerPlan = writer.prepareWrite(source, marker);
  const folderPlan = writer.prepareWriteFolder(source, folder);
  assert.equal(markerPlan.unchanged, true);
  assert.equal(folderPlan.unchanged, true);
  assert.deepEqual(Buffer.from(writer.buildFile(source, folderPlan)), Buffer.from(source));
});

test("Marker_ID differente: writer rifiuta la sostituzione", () => {
  const source = writeTag(fixture(), marker);
  assert.throws(() => writer.prepareWrite(source,
    "20261217_002501_12345678-1234-4234-8234-123456789abc"),
    /immutabile/);
});

test("Folder_ID differente: writer rifiuta la sostituzione", () => {
  let source = writeTag(fixture(), marker);
  source = writeTag(source, folder, true);
  assert.throws(() => writer.prepareWriteFolder(source, folder2), /immutabile/);
});

test("recordingDate resta invariata nel round-trip", () => {
  const source = fixture();
  const before = writer.readRecordingDate(source);
  let output = writeTag(source, marker);
  output = writeTag(output, folder, true);
  assert.equal(writer.readRecordingDate(output), before);
  assert.equal(reader.read(output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength)).recordingDate, before);
});

process.stdout.write("Tutti i test atom-level sono superati. Fixture sintetica: non è un video decodificabile.\n");
