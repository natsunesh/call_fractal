export function Logo({ size = 40 }: { size?: number }) {
  return (
    <img
      className="logo-img"
      src="/icon-192.png"
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <Logo size={compact ? 34 : 44} />
      <div className="brand-text">
        <div className="brand-title">Звоните фракталу</div>
        {!compact && <div className="brand-sub">локальный вестник</div>}
      </div>
    </div>
  );
}
