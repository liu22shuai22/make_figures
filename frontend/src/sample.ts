import courseSelection from '../../examples/course-selection.json'

/**
 * 「载入选课样例」使用仓库里 examples/course-selection.json 的原始内容，
 * 走和导入完全相同的解析路径，保证样例与后端/仓库文件始终一致。
 */
export const SAMPLE_JSON: unknown = courseSelection
