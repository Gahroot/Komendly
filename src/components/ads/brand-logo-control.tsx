"use client";

import { useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { logoFileProblem } from "@/lib/ads/brand-logo";
import { AdsApiError, postJson } from "@/lib/ads/run-client";

export const LOGO_ADD_LABEL = "Add your logo";
export const LOGO_REPLACE_LABEL = "Not your logo? Add yours";

/**
 * Add your own logo (PNG, JPG or WebP, under 5 MB), or remove the one shown. The picture goes straight to storage, then the server
 * checks it and saves it as the brand's logo. `onChanged` runs after a logo was added or removed (the page reloads what it shows).
 */
export function BrandLogoControl({ brandId, hasLogo, onChanged }: { brandId: string; hasLogo: boolean; onChanged: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    const problem = logoFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy("upload");
    setError(null);
    try {
      const { url, key } = await postJson<{ url: string; key: string }>(`/api/ads/brands/${brandId}/logo-upload`, { bytes: file.size, type: file.type });
      const put = await fetch(url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
      if (!put.ok) throw new Error("upload failed");
      await postJson(`/api/ads/brands/${brandId}/logo`, { key });
      onChanged();
    } catch (err) {
      setError(err instanceof AdsApiError ? err.message : "That picture didn't upload. Please try again.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    setBusy("remove");
    setError(null);
    try {
      const res = await fetch(`/api/ads/brands/${brandId}/logo`, { method: "DELETE" });
      if (!res.ok) throw new Error("remove failed");
      onChanged();
    } catch {
      setError("Couldn't remove it. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2" data-testid="logo-control">
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Choose your logo picture" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={hasLogo ? "outline" : "default"} className="h-11" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
          {busy === "upload" ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />} {hasLogo ? LOGO_REPLACE_LABEL : LOGO_ADD_LABEL}
        </Button>
        {hasLogo && (
          <Button type="button" variant="ghost" className="h-11" disabled={busy !== null} onClick={() => void remove()}>
            {busy === "remove" ? <Loader2 className="animate-spin" aria-hidden /> : null} Remove logo
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
