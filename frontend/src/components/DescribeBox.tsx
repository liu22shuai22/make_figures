import type { ChangeEvent } from 'react'
import type { CanvasRatio, DiagramKind } from '../types'
import CanvasRatioSelect from './CanvasRatioSelect'
import { useLocale } from '../LocaleContext'

export const DESCRIBE_LIMIT = 4000

const ER_STARTER_TEXTS: Record<string, string> = {
  library:
    '读者可以借阅多本图书，同一本图书也可以被不同读者先后借阅，每次借阅要记录借出日期和归还日期；每本图书属于一个馆藏分类。',
  shop:
    '用户可以下多个订单，一个订单可以包含多种商品，每件商品要记录购买数量和成交单价；每个订单通过一次支付结清，支付记录支付方式与支付时间。',
  hr: '员工隶属于一个部门，每个部门可以有多名员工；员工每天打卡产生考勤记录，记录打卡时间和状态；员工可以提交请假单，请假单记录开始日期、结束日期和审批结果。',
}

const USECASE_STARTER_TEXTS: Record<string, string> = {
  library: '图书借阅系统里，读者可以借书、还书和查询馆藏；管理员也可以办理借书、还书，并协助查询馆藏。',
  ticket: '在线订票系统中，旅客可以查询车次、下单购票和退票；客服可以协助退票与改签咨询。',
  campus: '选课系统里，学生可以查询课程、选课和退课；教务员可以发布课程并审核容量调整。',
}

const SEQUENCE_STARTER_TEXTS: Record<string, string> = {
  login: '用户在前端输入账号密码并登录；前端把登录请求发给后端，后端查询数据库校验用户后返回令牌，前端再提示登录成功。',
  borrow: '读者在柜台借书：前台系统向馆藏服务查询是否可借，馆藏服务查库后返回结果，前台再创建借阅记录并告知读者。',
  pay: '用户提交订单支付：客户端请求支付网关，网关通知商户后端入账，后端写库后返回支付成功。',
}

interface DescribeBoxProps {
  text: string
  onTextChange: (value: string) => void
  onGenerate: () => void
  generating: boolean
  rendering: boolean
  replacing: boolean
  ratio: CanvasRatio
  onRatioChange: (ratio: CanvasRatio) => void
  error: string | null
  channelLabel?: string | null
  onOpenChannel?: () => void
  onLoadSample?: () => void
  sampleLabel?: string
  loggedIn?: boolean
  onLogin?: () => void
  diagramKind?: DiagramKind
  generateDisabledReason?: string | null
}

export default function DescribeBox({
  text,
  onTextChange,
  onGenerate,
  generating,
  rendering,
  replacing,
  ratio,
  onRatioChange,
  error,
  channelLabel,
  onOpenChannel,
  onLoadSample,
  sampleLabel,
  loggedIn = true,
  onLogin,
  diagramKind = 'er',
  generateDisabledReason = null,
}: DescribeBoxProps) {
  const { app } = useLocale()
  const d = app.describe
  const length = Array.from(text.trim()).length
  const empty = length === 0
  const overLimit = length > DESCRIBE_LIMIT
  const isUseCase = diagramKind === 'usecase'
  const isSequence = diagramKind === 'sequence'
  const starters = isSequence
    ? [
        { id: 'login', label: d.starterLogin, text: SEQUENCE_STARTER_TEXTS.login },
        { id: 'borrow', label: d.starterLib, text: SEQUENCE_STARTER_TEXTS.borrow },
        { id: 'pay', label: d.starterShop, text: SEQUENCE_STARTER_TEXTS.pay },
      ]
    : isUseCase
      ? [
          { id: 'library', label: d.starterLib, text: USECASE_STARTER_TEXTS.library },
          { id: 'ticket', label: d.starterTicket, text: USECASE_STARTER_TEXTS.ticket },
          { id: 'campus', label: d.starterCampus, text: USECASE_STARTER_TEXTS.campus },
        ]
      : [
          { id: 'library', label: d.starterLib, text: ER_STARTER_TEXTS.library },
          { id: 'shop', label: d.starterShop, text: ER_STARTER_TEXTS.shop },
          { id: 'hr', label: d.starterHr, text: ER_STARTER_TEXTS.hr },
        ]

  const busy = generating || rendering
  const phaseLabel = rendering ? d.phaseLayout : generating ? d.phaseGen : null
  const generateBlocked = Boolean(generateDisabledReason)
  const title = isSequence ? d.titleSeq : isUseCase ? d.titleUc : d.titleEr
  const placeholder = replacing
    ? isSequence
      ? d.phNextSeq
      : isUseCase
        ? d.phNextUc
        : d.phNextEr
    : isSequence
      ? d.phSeq
      : isUseCase
        ? d.phUc
        : d.phEr
  const sample = sampleLabel || (isSequence ? app.sampleSeq : isUseCase ? app.sampleUc : app.sampleEr)
  const genTitle = empty
    ? d.writeFirst
    : overLimit
      ? d.overLimit
      : generateDisabledReason
        ? generateDisabledReason
        : !loggedIn
          ? d.loginToGen
          : replacing
            ? d.replaceDraft
            : isSequence
              ? d.genSeqSpec
              : isUseCase
                ? d.genUcSpec
                : d.genErAuto
  const genLabel = !loggedIn && !generateBlocked
    ? d.loginThenGen
    : replacing
      ? isSequence
        ? d.genReplaceSeq
        : isUseCase
          ? d.genReplaceUc
          : d.genReplaceEr
      : isSequence
        ? d.genSeq
        : isUseCase
          ? d.genUc
          : d.genEr

  return (
    <section className={`describe${busy ? ' is-busy' : ''}`} aria-labelledby="describe-title" aria-busy={busy}>
      <div className="describe-head">
        <h3 id="describe-title">{title}</h3>
        {phaseLabel ? (
          <span className="describe-status" data-testid="describe-status">
            <span className="spinner spinner-sm spinner-accent" aria-hidden="true" />
            <span>
              <strong>{phaseLabel}</strong>
              {generating && !rendering ? d.complexWait : ''}
            </span>
          </span>
        ) : !loggedIn && onLogin ? (
          <button type="button" className="describe-login" onClick={onLogin} data-testid="describe-login">
            {d.notLogged}
          </button>
        ) : (
          channelLabel &&
          onOpenChannel && (
            <button type="button" className="describe-channel" onClick={onOpenChannel}>
              {channelLabel}
            </button>
          )
        )}
      </div>

      <textarea
        className="textarea"
        rows={5}
        value={text}
        placeholder={placeholder}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onTextChange(event.target.value)}
        aria-describedby="describe-counter"
        data-testid="describe-input"
        disabled={busy}
      />

      {!replacing && empty && (
        <div className="describe-starters">
          <span>{d.tryExample}</span>
          {starters.map((starter) => (
            <button
              key={starter.id}
              type="button"
              className="starter"
              onClick={() => onTextChange(starter.text)}
              data-testid={`starter-${starter.id}`}
            >
              {starter.label}
            </button>
          ))}
          {onLoadSample && (
            <button
              type="button"
              className="starter starter-sample"
              onClick={onLoadSample}
              disabled={generating || rendering}
              data-testid="load-sample"
            >
              {sample}
            </button>
          )}
        </div>
      )}

      <div className="describe-foot">
        <span
          id="describe-counter"
          className={`counter${overLimit ? ' is-over' : ''}`}
          data-testid="describe-counter"
        >
          {length} / {DESCRIBE_LIMIT} {d.chars}
        </span>
        <CanvasRatioSelect ratio={ratio} onChange={onRatioChange} disabled={busy || generateBlocked} />
        <button
          type="button"
          className={busy ? 'btn btn-primary is-busy' : replacing ? 'btn btn-generate' : 'btn btn-primary'}
          onClick={onGenerate}
          disabled={busy || empty || overLimit}
          title={genTitle}
          data-testid="generate"
          aria-busy={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-sm" aria-hidden="true" />
              {rendering ? app.busyLayoutEllipsis : app.busyGenerateEllipsis}
            </>
          ) : (
            genLabel
          )}
        </button>
      </div>

      {error && (
        <p className="field-error" role="alert" data-testid="describe-error">
          {error}
          {onLogin && (error.includes('登录') || /sign in/i.test(error)) && (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={onLogin}>
                {app.goLogin}
              </button>
            </>
          )}
        </p>
      )}
    </section>
  )
}
