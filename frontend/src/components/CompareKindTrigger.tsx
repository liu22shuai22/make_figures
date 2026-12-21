import { useLocale } from '../LocaleContext'

export default function CompareKindTrigger({
  onOpen,
  disabled,
}: {
  onOpen: () => void
  disabled?: boolean
}) {
  const { app: t } = useLocale()

  return (
    <button
      type="button"
      className="compare-open"
      onClick={onOpen}
      disabled={disabled}
      aria-haspopup="dialog"
      data-testid="open-compare"
    >
      {t.compare.open}
    </button>
  )
}
