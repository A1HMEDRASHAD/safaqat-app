/* Passkey (مفتاح مرور) sign-in — Ahmed 2026-12-22.
   Why it never appeared in the app: the old passkey was a web-only 2FA
   factor, hidden on native, and the Capacitor WebView origin is
   https://localhost, so WebAuthn there can never sync to Google
   Password Manager / Samsung Pass / Apple Passwords.
   Now: native Android uses Credential Manager (the system sheet that
   offers Google Password Manager, Samsung Pass/Wallet, etc.) with
   RP app.safaqatkitabiya.com (assetlinks get_login_creds); the web
   uses navigator.credentials on the real domain (Apple/Google/etc.).
   The bridge verifies the signature and issues a Firebase custom
   token, so a passkey is a full sign-in, not only a second factor. */
export const PASSKEY_RP_ID = "app.safaqatkitabiya.com";
const BRIDGE = "https://api.safaqatkitabiya.com";

const b64uToBuf = (s) => {
  s = String(s).replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s); const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b.buffer;
};
const bufToB64u = (b) => {
  const u = new Uint8Array(b); let bin = "";
  u.forEach((x) => { bin += String.fromCharCode(x); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export function isNativePasskeyAvailable() {
  return Boolean(window.Capacitor?.Plugins?.SaadNative?.passkeyGet);
}
export function isPasskeyAvailable() {
  return isNativePasskeyAvailable() || Boolean(window.PublicKeyCredential && navigator.credentials);
}

async function bridgePost(path, body, token = "") {
  const res = await fetch(`${BRIDGE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok !== true) throw new Error(data?.message || "تعذر إتمام مفتاح المرور.");
  return data;
}

/* Create a passkey for the signed-in account (security settings).
   Returns the bridge verify payload to POST back. */
export async function passkeyCreateCredential(options) {
  const request = {
    challenge: options.challenge,
    rp: { name: "Safaqat Kitabiya", id: PASSKEY_RP_ID },
    user: { id: options.userId, name: options.userName, displayName: options.userName },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    attestation: "none",
    timeout: 120000,
    excludeCredentials: (options.exclude || []).map((id) => ({ type: "public-key", id }))
  };
  if (isNativePasskeyAvailable()) {
    const out = await window.Capacitor.Plugins.SaadNative.passkeyCreate({ requestJson: JSON.stringify(request) });
    const parsed = JSON.parse(out.responseJson);
    return {
      id: parsed.id, rpId: PASSKEY_RP_ID,
      clientDataJSON: parsed.response.clientDataJSON,
      attestationObject: parsed.response.attestationObject
    };
  }
  if (!window.PublicKeyCredential) throw new Error("مفاتيح المرور غير مدعومة على هذا الجهاز/المتصفح.");
  const cred = await navigator.credentials.create({ publicKey: {
    ...request,
    challenge: b64uToBuf(request.challenge),
    rp: { name: request.rp.name, id: location.hostname },
    user: { ...request.user, id: b64uToBuf(request.user.id) },
    excludeCredentials: request.excludeCredentials.map((c) => ({ type: "public-key", id: b64uToBuf(c.id) }))
  } });
  return {
    id: bufToB64u(cred.rawId), rpId: location.hostname,
    clientDataJSON: bufToB64u(cred.response.clientDataJSON),
    attestationObject: bufToB64u(cred.response.attestationObject)
  };
}

/* Assert a passkey. allowIds empty = discoverable (login page). */
export async function passkeyGetCredential({ challenge, allowIds = [] }) {
  const request = {
    challenge, rpId: PASSKEY_RP_ID, timeout: 120000,
    userVerification: "preferred",
    ...(allowIds.length ? { allowCredentials: allowIds.map((id) => ({ type: "public-key", id })) } : {})
  };
  if (isNativePasskeyAvailable()) {
    const out = await window.Capacitor.Plugins.SaadNative.passkeyGet({ requestJson: JSON.stringify(request) });
    const parsed = JSON.parse(out.responseJson);
    return {
      id: parsed.id, rpId: PASSKEY_RP_ID,
      clientDataJSON: parsed.response.clientDataJSON,
      authenticatorData: parsed.response.authenticatorData,
      signature: parsed.response.signature,
      userHandle: parsed.response.userHandle || ""
    };
  }
  if (!window.PublicKeyCredential) throw new Error("مفاتيح المرور غير مدعومة على هذا الجهاز/المتصفح.");
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: b64uToBuf(challenge), rpId: location.hostname, timeout: 120000,
    userVerification: "preferred",
    ...(allowIds.length ? { allowCredentials: allowIds.map((id) => ({ type: "public-key", id: b64uToBuf(id) })) } : {})
  } });
  return {
    id: bufToB64u(cred.rawId), rpId: location.hostname,
    clientDataJSON: bufToB64u(cred.response.clientDataJSON),
    authenticatorData: bufToB64u(cred.response.authenticatorData),
    signature: bufToB64u(cred.response.signature),
    userHandle: cred.response.userHandle ? bufToB64u(cred.response.userHandle) : ""
  };
}

/* Full passkey sign-in from the login page. Returns a Firebase
   custom token for signInWithPasskeyToken(). */
export async function passkeyLogin() {
  const options = await bridgePost("/passkey/login/options", {});
  const assertion = await passkeyGetCredential({ challenge: options.challenge });
  const verified = await bridgePost("/passkey/login/verify", {
    challengeId: options.challengeId, ...assertion
  });
  if (!verified.customToken) throw new Error("تعذر إتمام الدخول بمفتاح المرور.");
  return verified.customToken;
}
