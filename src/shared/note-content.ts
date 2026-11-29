// Older notes could contain both a 120-character title and a 50,000-character body.
export const noteContentLimit = 50_121

export function noteContent(content: string, legacyTitle = ''): string {
  if (!legacyTitle.trim() || legacyTitle === '新便签' || legacyTitle === '未命名便签') return content
  return content ? legacyTitle + '\n' + content : legacyTitle
}
