import { describe, expect, it } from 'vitest'
import { previewHtml } from './paperPreview'

const sample = `# 商品交易管理系统设计说明

## 摘要

**系统采用前后端分离架构**，通过独立服务协调完成订单与库存状态的一致性管理。

## 1. 系统需求分析

### 1.1 功能需求

- 顾客能够浏览商品、提交订单及完成支付。
- 店铺能够维护商品库存及处理订单。

### 1.2 核心业务规则

1. 库存不足时禁止创建待支付订单。
2. 创建待支付订单时必须预留库存。

## 2. 系统设计

### 2.1 技术架构

订单状态由 \`PENDING_PAYMENT\` 转换为 \`PAID\` 或 \`CANCELLED\`。

*库存预留与实际库存扣减属于不同的业务操作。*

### 2.2 订单状态定义

| 状态编码 | 中文名称 | 业务含义 |
| --- | --- | --- |
| PENDING_PAYMENT | 待支付 | 已预留库存 |
| PAID | 已支付 | 已确认库存扣减 |
| CANCELLED | 已取消 | 已释放预留库存 |

## 3. 接口设计

\`\`\`json
{
  "orderId": "TEST-20261218-001",
  "status": "PENDING_PAYMENT",
  "quantity": 2
}
\`\`\`

## 4. 测试方案

> 本章节使用虚构测试数据，不涉及真实订单及个人信息。

## 5. 参考资料

[Spring Boot 官方网站](https://spring.io/projects/spring-boot)
`

describe('previewHtml', () => {
  it('keeps headings, paragraphs and lists while rendering common Markdown', () => {
    const html = previewHtml(sample)
    expect(html).toContain('<h1>商品交易管理系统设计说明</h1>')
    expect(html).toContain('<h2>摘要</h2>')
    expect(html).toContain('<h3>1.1 功能需求</h3>')
    expect(html).toContain('<strong>系统采用前后端分离架构</strong>')
    expect(html).toContain('<em>库存预留与实际库存扣减属于不同的业务操作。</em>')
    expect(html).toContain('<code>PENDING_PAYMENT</code>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<table>')
    expect(html).toContain('<th>状态编码</th>')
    expect(html).toContain('<td>待支付</td>')
    expect(html).toContain('<pre><code class="language-json">')
    expect(html).toContain('  &quot;quantity&quot;: 2')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('href="https://spring.io/projects/spring-boot"')
    expect(html).not.toContain('**系统采用')
    expect(html).not.toContain('| 状态编码 |')
    expect(html).not.toContain('[Spring Boot 官方网站]')
  })

  it('does not rewrite underscores inside identifiers as italics', () => {
    expect(previewHtml('状态 PENDING_PAYMENT 保持原样')).toContain('PENDING_PAYMENT')
    expect(previewHtml('状态 PENDING_PAYMENT 保持原样')).not.toContain('<em>')
  })

  it('escapes raw HTML and rejects unsafe links', () => {
    const html = previewHtml('<script>alert(1)</script>\n\n[x](javascript:alert(1))')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('[x](javascript:alert(1))')
  })

  it('returns an empty string for blank manuscripts', () => {
    expect(previewHtml('  \n')).toBe('')
  })
})
