// Reset tokens (pure), the shared password rule and the reset email.
import { describe, expect, it } from "vitest";
import { checkResetToken, readResetToken, resetSecret, ResetUnavailableError, RESET_TTL_SECONDS, signResetToken } from "../password-reset";
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem, passwordSchema } from "../password-rules";
import { passwordResetEmail } from "../password-reset-email";

const SECRET = "test-secret-that-is-long-enough-0123456789";
const NOW = new Date("2026-12-01T12:00:00Z");
const alice = { id: "user_alice", passwordHash: `${"a".repeat(32)}:${"b".repeat(100)}0123456789abcdef` };
const bob = { id: "user_bob", passwordHash: `${"c".repeat(32)}:${"d".repeat(100)}fedcba9876543210` };
const later = (s: number) => new Date(NOW.getTime() + s * 1000);

describe("reset token", () => {
  const token = signResetToken(alice, NOW, SECRET);

  it("is two url-safe parts and carries only the user id and the end time", () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(readResetToken(token)).toEqual({ uid: "user_alice", exp: Math.floor(NOW.getTime() / 1000) + RESET_TTL_SECONDS });
  });
  it("is valid for its user right after it is made and until the hour ends", () => {
    expect(checkResetToken(token, alice, NOW, SECRET)).toBe("ok");
    expect(checkResetToken(token, alice, later(RESET_TTL_SECONDS - 1), SECRET)).toBe("ok");
  });
  it("expires after one hour (and not a second later)", () => {
    expect(checkResetToken(token, alice, later(RESET_TTL_SECONDS), SECRET)).toBe("expired");
    expect(checkResetToken(token, alice, later(RESET_TTL_SECONDS * 5), SECRET)).toBe("expired");
  });
  it("rejects a tampered body or signature", () => {
    const [body, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ uid: "user_alice", exp: Math.floor(NOW.getTime() / 1000) + 999999 })).toString("base64url");
    expect(checkResetToken(`${forged}.${sig}`, alice, NOW, SECRET)).toBe("invalid");
    expect(checkResetToken(`${body}.${sig.slice(0, -2)}AA`, alice, NOW, SECRET)).toBe("invalid");
    expect(checkResetToken(`${body}.`, alice, NOW, SECRET)).toBe("invalid");
    expect(checkResetToken(`${body}.${sig}.extra`, alice, NOW, SECRET)).toBe("invalid");
    expect(checkResetToken("", alice, NOW, SECRET)).toBe("invalid");
    expect(checkResetToken("not a token", alice, NOW, SECRET)).toBe("invalid");
  });
  it("does not verify under a different secret", () => {
    expect(checkResetToken(token, alice, NOW, "another-secret-that-is-long-enough-99")).toBe("invalid");
  });
  it("is useless for another user, even one whose id is swapped in", () => {
    expect(checkResetToken(token, bob, NOW, SECRET)).toBe("invalid");
    const [, sig] = token.split(".") as [string, string];
    const swapped = Buffer.from(JSON.stringify({ uid: "user_bob", exp: Math.floor(NOW.getTime() / 1000) + RESET_TTL_SECONDS })).toString("base64url");
    expect(checkResetToken(`${swapped}.${sig}`, bob, NOW, SECRET)).toBe("invalid");
  });
  it("stops working the moment the password changes (single use)", () => {
    const changed = { ...alice, passwordHash: `${"e".repeat(32)}:${"f".repeat(100)}1111222233334444` };
    expect(checkResetToken(token, changed, NOW, SECRET)).toBe("invalid");
  });
  it("closes when there is no secret: sign and check both throw, nothing falls back to a default", () => {
    expect(() => signResetToken(alice, NOW, null)).toThrow(ResetUnavailableError);
    expect(() => checkResetToken(token, alice, NOW, null)).toThrow(ResetUnavailableError);
  });
  it("two tokens for the same user at different times differ", () => {
    expect(signResetToken(alice, later(5), SECRET)).not.toBe(token);
  });
  it("readResetToken refuses junk claims", () => {
    const enc = (v: unknown) => `${Buffer.from(JSON.stringify(v)).toString("base64url")}.sig`;
    expect(readResetToken(enc({ uid: "u", exp: 1.5 }))).toBeNull();
    expect(readResetToken(enc({ uid: "", exp: 5 }))).toBeNull();
    expect(readResetToken(enc({ uid: 7, exp: 5 }))).toBeNull();
    expect(readResetToken(enc(null))).toBeNull();
    expect(readResetToken("x".repeat(2000))).toBeNull();
  });
});

describe("resetSecret", () => {
  it("prefers the dedicated variable, then the existing email-link secret, and rejects short or missing values", () => {
    expect(resetSecret({ ADS_PASSWORD_RESET_SECRET: SECRET, LIFECYCLE_EMAIL_SECRET: "x".repeat(40) })).toBe(SECRET);
    expect(resetSecret({ LIFECYCLE_EMAIL_SECRET: SECRET })).toBe(SECRET);
    expect(resetSecret({ LIFECYCLE_EMAIL_SECRET: "short" })).toBeNull();
    expect(resetSecret({})).toBeNull();
  });
});

describe("password rules (one rule for sign-up and reset)", () => {
  it("passwordProblem and passwordSchema agree at the edges", () => {
    for (const pw of ["", "a", "a".repeat(PASSWORD_MIN - 1), "a".repeat(PASSWORD_MIN), "a".repeat(PASSWORD_MAX), "a".repeat(PASSWORD_MAX + 1)]) {
      expect(passwordProblem(pw) === null).toBe(passwordSchema.safeParse(pw).success);
    }
    expect(PASSWORD_MIN).toBe(8);
    expect(passwordProblem("short")).toBe("Use at least 8 characters.");
  });
});

describe("password reset email", () => {
  const mail = passwordResetEmail("Sam", "https://www.komendly.com/ads/reset-password?token=abc.def", "https://www.komendly.com");
  it("is plain, from Komendly, with the link, the 1-hour limit and the ignore line", () => {
    expect(mail.subject).toBe("Reset your Komendly password");
    expect(mail.text).toContain("Hi Sam,");
    expect(mail.text).toContain("https://www.komendly.com/ads/reset-password?token=abc.def");
    expect(mail.text).toContain("1 hour");
    expect(mail.text).toContain("If you didn't ask for this, ignore this email.");
    expect(mail.html).toContain('href="https://www.komendly.com/ads/reset-password?token=abc.def"');
    expect(mail.html).toContain("Choose a new password");
    expect(mail.html).toContain("1 hour");
    expect(mail.html).toContain("ask for this, ignore this email.");
  });
  it("greets 'Hi there' without a name and escapes a hostile one", () => {
    expect(passwordResetEmail(null, "https://x.test/a", "https://x.test").text).toContain("Hi there,");
    expect(passwordResetEmail("<script>x</script>", "https://x.test/a", "https://x.test").html).not.toContain("<script>x");
  });
  it("makes no promises and never says 'authenticate' or 'credentials'", () => {
    expect(`${mail.text} ${mail.html}`).not.toMatch(/authenticat|credential|unlimited|guarantee/i);
  });
});
