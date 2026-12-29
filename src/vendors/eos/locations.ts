import type {InputLine, Ref} from '../../types.ts'

// A Ref can cover an entire interface, ACL or routing process. Search only the
// commands in that scope. Never include input text in the diagnostic.
export function matchingLines(ref:Ref,input:InputLine[],field:RegExp):number[] {
  return ref.lines.filter(n=>{
    const line=input[n-1]
    return line && !line.skip && field.test(line.text.trim())
  })
}
export function settingLine(ref:Ref,input:InputLine[],field:RegExp):number {
  return matchingLines(ref,input,field).at(-1)??ref.lines[0]
}
