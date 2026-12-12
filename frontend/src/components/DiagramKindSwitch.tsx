import type { DiagramKind } from '../types'
import { useLocale } from '../LocaleContext'

interface Props {
  value: DiagramKind | 'flow' | 'papers'
  onChange: (kind: DiagramKind) => void
  onFlow?: () => void
  disabled?: boolean
}

export default function DiagramKindSwitch({ value, onChange, disabled, onFlow }: Props) {
  const { locale, app: t } = useLocale()
  const options: { id: DiagramKind; label: string }[] = [
    { id: 'er', label: 'E-R' },
    { id: 'usecase', label: t.kindUsecase },
    { id: 'sequence', label: t.kindSequence },
  ]

  return (
    <div className="kind-switch" role="group" aria-label={t.kindAria} data-testid="diagram-kind-switch">
      {options.map((option) => {
        const on = value === option.id
        return (
          <button
            key={option.id}
            type="button"
            className={'kind-switch-btn' + (on ? ' is-on' : '')}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(option.id)}
            data-testid={`kind-${option.id}`}
          >
            {option.label}
          </button>
        )
      })}
      {onFlow && (
        <button
          type="button"
          className={'kind-switch-btn' + (value === 'flow' ? ' is-on' : '')}
          aria-pressed={value === 'flow'}
          disabled={disabled}
          onClick={onFlow}
          data-testid="kind-flow"
        >
          {locale === 'zh' ? '流程图' : 'Flow'}
        </button>
      )}
    </div>
  )
}
