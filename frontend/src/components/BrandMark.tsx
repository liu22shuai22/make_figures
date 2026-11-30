interface BrandMarkProps {
  /** 边长（px），默认 34 */
  size?: number
  className?: string
}

/**
 * 品牌标记：语义沙——描述行与沙粒凝成可编辑结构。
 * 沙点在小尺寸下用实心圆，节点用描边，避免糊成一团。
 */
export default function BrandMark({ size = 34, className }: BrandMarkProps) {
  return (
    <span
      className={className ? `brand-mark ${className}` : 'brand-mark'}
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(6, Math.round(size * 0.27)),
      }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" width={size} height={size} fill="none" aria-hidden="true">
        {/* 描述行 */}
        <path d="M5 8.2h7.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        <path d="M5 11.8h5.8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        {/* 沙粒：由疏到密，暗示「语义沙」凝结 */}
        <circle cx="6.2" cy="16.2" r="0.95" fill="currentColor" />
        <circle cx="9.1" cy="15.4" r="0.85" fill="currentColor" />
        <circle cx="8.2" cy="18.1" r="0.75" fill="currentColor" />
        <circle cx="11.4" cy="17.2" r="1.05" fill="currentColor" />
        <circle cx="12.6" cy="14.8" r="0.7" fill="currentColor" />
        <circle cx="14.2" cy="16.6" r="0.9" fill="currentColor" />
        {/* 凝成箭头 */}
        <path d="M15.4 13h2.6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        <path
          d="M16.8 11.2 19.2 13 16.8 14.8"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* 结构节点图 */}
        <circle cx="24.2" cy="9.2" r="3" stroke="currentColor" strokeWidth="1.65" />
        <circle cx="20.4" cy="22.4" r="3" stroke="currentColor" strokeWidth="1.65" />
        <circle cx="26.9" cy="22.4" r="3" stroke="currentColor" strokeWidth="1.65" />
        <path
          d="M24.2 12.2v5.4M22.4 20.3l-1.1 1M25.9 20.3l1.1 1"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        {/* 落在结构旁的余沙 */}
        <circle cx="28.6" cy="14.2" r="0.7" fill="currentColor" />
        <circle cx="17.8" cy="20.8" r="0.65" fill="currentColor" />
      </svg>
    </span>
  )
}
