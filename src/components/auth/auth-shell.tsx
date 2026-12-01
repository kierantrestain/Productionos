/** Shared frame for sign-in, registration, recovery and invitation screens. */
export function AuthShell({ title, subtitle, eyebrow, wide, children }: { title: string; subtitle?: React.ReactNode; eyebrow?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card" style={wide ? { width: "min(460px, 100%)" } : undefined}>
        <div className="brand" style={{ padding: "0 0 20px" }}><span className="brand-mark">B</span><div>Bang On OS<small>{eyebrow ?? "Business operating system"}</small></div></div>
        <h1 style={{ marginBottom: 4 }}>{title}</h1>
        {subtitle && <p className="muted" style={{ marginBottom: 20 }}>{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
