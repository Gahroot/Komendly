// A short FAQ (3 to 4 questions) for the agency and partner pages: closed <details>, plain answers. Server component.
export function PageFaq({ items, id = "faq-h" }: { items: readonly { q: string; a: string }[]; id?: string }) {
  return (
    <section aria-labelledby={id} className="mx-auto mt-10 max-w-2xl">
      <h2 id={id} className="font-display text-2xl font-medium">Questions</h2>
      <div className="mt-4 space-y-3">
        {items.slice(0, 4).map((f) => (
          <details key={f.q} className="glass rounded-2xl p-4">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">{f.q}</summary>
            <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
