const enc = new TextEncoder();
const MAGIC = "\x00ENCv1\x00";
const MAGIC_BYTES = enc.encode(MAGIC);
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const DEBOUNCE_MS = 50;

function b64ToBytes(b64) {
    const bin = atob(b64.trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function deriveKey(pass, salt) {
    const material = await crypto.subtle.importKey(
        "raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
        material,
        { name: "AES-CTR", length: 256 },
        false,
        ["decrypt"]
    );
}

function hasMagic(bytes) {
    if (bytes.length < MAGIC_BYTES.length) return false;
    for (let i = 0; i < MAGIC_BYTES.length; i++)
        if (bytes[i] !== MAGIC_BYTES[i]) return false;
        return true;
}

function sanitizeText(bytes) {
    let s = "";
    for (const b of bytes) {
        if (b === 0x0a) s += "\n";
        else if (b === 0x09) s += "  ";
        else if (b >= 0x20 && b <= 0x7e) s += String.fromCharCode(b);
        else s += " ";
    }
    return s;
}

function randomAlnum(bytes) {
    let s = "", col = 0;
    for (const b of bytes) {
        if (col >= 16 && (b & 0x1f) === 0) { s += "\n"; col = 0; continue; }
        if (col >= 3  && (b & 0x07) === 0) { s += " ";  col = 0; continue; }
        s += ALNUM[b % ALNUM.length];
        col++;
    }
    return s;
}

document.querySelectorAll(".enc-block").forEach(block => {
    const input  = block.querySelector(".enc-input");
    const output = block.querySelector(".enc-output");

    let timer  = null;
    let runId  = 0;
    let solved = false;

    async function tryDecrypt() {
        const pass = input.value;

        if (!pass) {
            output.hidden = true;
            output.textContent = "";
            output.classList.remove("solved");
            solved = false;
            return;
        }

        const myRun = ++runId;
        output.hidden = false;
        if (!output.textContent) output.textContent = "[decrypting...]";

        try {
            const blob    = b64ToBytes(block.dataset.cipher);
            const salt    = blob.slice(0, 16);
            const counter = blob.slice(16, 32);
            const ct      = blob.slice(32);
            const key     = await deriveKey(pass, salt);
            const pt      = new Uint8Array(await crypto.subtle.decrypt(
                { name: "AES-CTR", counter, length: 128 }, key, ct
            ));

            if (myRun !== runId) return;

            if (hasMagic(pt)) {
                solved = true;
                output.classList.add("solved");
                output.textContent = sanitizeText(pt.slice(MAGIC_BYTES.length));
            } else {
                solved = false;
                output.classList.remove("solved");
                output.textContent = randomAlnum(pt);
            }
        } catch (e) {
            if (myRun !== runId) return;
            output.textContent = "[error reading blob]";
        }
    }

    input.addEventListener("input", () => {
        solved = false;
        output.classList.remove("solved");
        clearTimeout(timer);
        timer = setTimeout(tryDecrypt, DEBOUNCE_MS);
    });

    if (input.value) tryDecrypt();
});
