
// usage:
//   node encrypt.mjs "PASSKEY" secret.txt

import { webcrypto as crypto } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { argv, stdin, stdout, stderr } from "node:process";

const ITERATIONS = 310_000;
const SALT_LEN   = 16;
const CTR_LEN    = 16;
const KEY_BITS   = 256;
const MAGIC      = new TextEncoder().encode("\x00ENCv1\x00"); // 8 bytes

const te = new TextEncoder();

async function deriveKey(pass, salt, usage) {
    const material = await crypto.subtle.importKey(
        "raw", te.encode(pass), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
        material,
        { name: "AES-CTR", length: KEY_BITS },
        false,
        [usage]
    );
}

async function encrypt(pass, plaintext) {
    const salt    = crypto.getRandomValues(new Uint8Array(SALT_LEN));
    const counter = crypto.getRandomValues(new Uint8Array(CTR_LEN));
    const key     = await deriveKey(pass, salt, "encrypt");

    const pt = new Uint8Array(MAGIC.length + plaintext.length);
    pt.set(MAGIC, 0);
    pt.set(plaintext, MAGIC.length);

    const ct = new Uint8Array(
        await crypto.subtle.encrypt(
            { name: "AES-CTR", counter, length: 128 }, key, pt
        )
    );

    const blob = new Uint8Array(SALT_LEN + CTR_LEN + ct.length);
    blob.set(salt,    0);
    blob.set(counter, SALT_LEN);
    blob.set(ct,      SALT_LEN + CTR_LEN);
    return blob;
}

async function decrypt(pass, blob) {
    const salt    = blob.slice(0, SALT_LEN);
    const counter = blob.slice(SALT_LEN, SALT_LEN + CTR_LEN);
    const ct      = blob.slice(SALT_LEN + CTR_LEN);
    const key     = await deriveKey(pass, salt, "decrypt");

    const pt = new Uint8Array(
        await crypto.subtle.decrypt(
            { name: "AES-CTR", counter, length: 128 }, key, ct
        )
    );

    if (pt.length < MAGIC.length) {
        throw new Error("decrypted payload shorter than sentinel");
    }
    for (let i = 0; i < MAGIC.length; i++) {
        if (pt[i] !== MAGIC[i]) {
            throw new Error("sentinel mismatch (wrong key or corrupt blob)");
        }
    }
    return pt.slice(MAGIC.length);
}

function printHelp() {
    stderr.write(
        "Usage: node encrypt.mjs <passkey> [source] [-o output.b64] [--verify]\n" +
        "  source defaults to stdin ('-')\n" +
        "  --verify decrypts the blob and checks the sentinel + round-trip\n"
    );
}

function parseArgs(args) {
    const out = { verify: false, source: "-", output: null };
    const positional = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if      (a === "--verify")               out.verify = true;
        else if (a === "-o" || a === "--output") out.output = args[++i];
        else if (a === "-h" || a === "--help")   { printHelp(); process.exit(0); }
        else positional.push(a);
    }
    if (positional.length === 0) { printHelp(); process.exit(1); }
    out.passkey = positional[0];
    if (positional[1]) out.source = positional[1];
    return out;
}

function readStdin() {
    return new Promise((resolve, reject) => {
        const chunks = [];
        stdin.on("data", c => chunks.push(c));
        stdin.on("end",  () => resolve(Buffer.concat(chunks)));
        stdin.on("error", reject);
    });
}

async function main() {
    const opts = parseArgs(argv.slice(2));

    const plaintext = opts.source === "-"
    ? new Uint8Array(await readStdin())
    : readFileSync(opts.source);

    const blob = await encrypt(opts.passkey, plaintext);

    if (opts.verify) {
        const round = await decrypt(opts.passkey, blob);
        const same =
        round.length === plaintext.length &&
        round.every((b, i) => b === plaintext[i]);
        if (!same) {
            stderr.write("[fail] round-trip failed (sentinel ok, plaintext mismatch)\n");
            process.exit(2);
        }
        stderr.write("[ok] round-trip verified (sentinel + plaintext match)\n");
    }

    const b64 = Buffer.from(blob).toString("base64");
    if (opts.output) {
        writeFileSync(opts.output, b64 + "\n");
        stderr.write(`[ok] wrote ${opts.output} (${b64.length} chars)\n`);
    } else {
        stdout.write(b64 + "\n");
    }
}

main().catch(err => { stderr.write(String(err) + "\n"); process.exit(1); });
