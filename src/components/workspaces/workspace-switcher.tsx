"use client";
import { Check, ChevronsUpDown, Loader2, Pencil, Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { openClient, pathAfterSwitch, useWorkspaces } from "./workspace-context";

function Initial({ name }: { name: string }) {
  return <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-lg bg-[var(--studio-gold)] text-xs font-bold text-[var(--studio-gold-ink)]">{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}

/** "Which client am I in?" Shown only to people who have clients or may add them. */
export function WorkspaceSwitcher({ className }: { className?: string }) {
  const view = useWorkspaces();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<"add" | "rename" | null>(null);
  if (!view) return null;
  const active = view.options.find((o) => o.id === view.activeId) ?? view.options[0];
  if (!active) return null;
  const clients = view.options.length - 1;
  const full = clients >= view.limit;

  const pick = async (id: string) => {
    if (id === view.activeId) return;
    setBusy(true);
    if (!(await openClient(id, pathAfterSwitch(pathname)))) {
      setBusy(false);
      toast.error("We couldn't switch clients. Try again.");
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={busy}
          data-testid="workspace-switcher"
          aria-label={`Working in ${active.name}. Switch client`}
          className={cn("flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-border bg-white/5 px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-gold)] disabled:opacity-70", className)}
        >
          <Initial name={active.name} />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] leading-tight text-muted-foreground">Working in</span>
            <span className="block truncate text-sm font-semibold leading-tight">{active.name}</span>
          </span>
          {busy ? <Loader2 aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" /> : <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-60 ![background:linear-gradient(var(--popover),var(--popover)),var(--background)]">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Switch client</DropdownMenuLabel>
          {view.options.map((o) => (
            <DropdownMenuItem key={o.id} onSelect={() => void pick(o.id)} aria-current={o.id === view.activeId ? "true" : undefined} className="min-h-11 gap-2.5">
              <Initial name={o.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{o.name}</span>
                {o.site ? <span className="block truncate text-xs text-muted-foreground">{o.site}</span> : null}
              </span>
              {o.id === view.activeId ? <Check aria-hidden className="text-[var(--studio-gold)]" /> : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {view.canAdd ? (
            <DropdownMenuItem disabled={full} onSelect={() => setForm("add")} className="min-h-11"><Plus aria-hidden />{full ? `${clients} of ${view.limit} clients used` : "Add a client"}</DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => setForm("rename")} className="min-h-11"><Pencil aria-hidden />Rename {active.name}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={form !== null} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="sm:max-w-md">{form ? <ClientForm key={form} mode={form} current={active} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function ClientForm({ mode, current }: { mode: "add" | "rename"; current: { id: string; name: string } }) {
  const [name, setName] = useState(mode === "rename" ? current.name : "");
  const [website, setWebsite] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const add = mode === "add";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) return setError("Type a name first.");
    setSaving(true);
    setError(null);
    const res = await fetch("/api/ads/workspaces", { method: add ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(add ? { name, ...(website.trim() ? { website } : {}) } : { id: current.id, name }) }).catch(() => null);
    if (res?.ok) return window.location.assign(add ? "/studio" : window.location.pathname);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null | undefined;
    setSaving(false);
    setError(body?.error ?? "That didn't save. Check your connection and try again.");
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{add ? "Add a client" : `Rename ${current.name}`}</DialogTitle>
        <DialogDescription>{add ? "Each client gets its own chats, ads, limits, and Meta and Google accounts. All clients share your plan and credits." : "Only the name changes."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>{add ? "Client name" : "Name"}</Label>
        <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" className="h-11" aria-invalid={!!error && !name.trim()} />
      </div>
      {add ? (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-site`}>Website (optional)</Label>
          <Input id={`${id}-site`} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="easefolio.com" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} className="h-11" aria-describedby={`${id}-hint`} />
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">Ozzy reads it so he knows what they sell.</p>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <DialogFooter>
        <Button type="submit" disabled={saving} className="h-11">{saving ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : null}{add ? "Add client" : "Save name"}</Button>
      </DialogFooter>
    </form>
  );
}
