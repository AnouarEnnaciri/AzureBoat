/** Decrypts `openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -base64 -A` output (the workflow publishes the demo credentials this way). */
export async function decryptOpenSsl(b64: string, passphrase: string, iterations = 100000): Promise<string> {
  const bin = atob(b64.trim());
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (bytes.length < 32 || new TextDecoder().decode(bytes.slice(0, 8)) !== "Salted__") throw new Error("not an openssl salted blob");
  const salt = bytes.slice(8, 16);
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  const derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 384));
  const key = await crypto.subtle.importKey("raw", derived.slice(0, 32), "AES-CBC", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: derived.slice(32, 48) }, key, bytes.slice(16));
  return new TextDecoder().decode(plain);
}
