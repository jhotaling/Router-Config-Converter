import type {ParseContext} from '../../types.ts'

export interface Leaf {
  n: number
  words: string[]
  lines: number[]
}

// Flatten Junos hierarchy without losing the lines that supplied its context.
// Quoted tokens never participate in parsing braces, comments or semicolons.
interface Token { value:string; quoted?:boolean }
type Frame = {n:number; words:string[]; lines:number[]; inactive:boolean; hasContent:boolean}

export function statements(ctx:ParseContext):Leaf[] {
  const leaves:Leaf[] = []
  const frames:Frame[] = []
  const disabled = new Set<string>()
  let pending:string[] = []
  let spans:number[] = []
  let comment = 0
  let limit=false
  let mode:'set'|'tree'|undefined
  const fail = (n:number,reason:string) => ctx.issue(n,'JUNOS_SYNTAX',reason)
  function add(leaf:Leaf) {
    const {n,words}=leaf
    if (limit) return
    if (leaves.length>=30000) {
      fail(n,'Expanded Junos statements exceed the supported 30,000-line limit.')
      limit=true
      return
    }
    const open=words.indexOf('[')
    if (open===-1 && !words.includes(']')) {
      leaves.push(leaf)
      return
    }
    // A next-hop list is a set of independently addressable configuration
    // paths. Policy lists and ordered expressions need different semantics.
    const hops=words.slice(open+1,-1)
    if (open<1 || words[open-1]!=='next-hop' || words.at(-1)!==']' ||
        !hops.length || !hops.every(h=>/^[a-fA-F0-9.:]+$/.test(h)) || words.indexOf(']')!==words.length-1) {
      fail(n,'Only complete static next-hop address lists are supported. Review the list and its order.')
      return
    }
    const path=words.slice(0,open)
    if (leaves.length+hops.length>30000) {
      fail(n,'Expanded Junos statements exceed the supported 30,000-line limit.')
      limit=true
      return
    }
    for (const hop of hops) leaves.push({...leaf,words:[...path,hop]})
  }
  for (const line of ctx.lines) {
    const {n,text,skip}=line
    if (skip) continue
    const tokens:Token[] = []
    let hadComment=!!comment
    for (let i=0; i<text.length;) {
      if (comment) {
        const close = text.indexOf('*/',i)
        if (close < 0) break
        comment = 0
        i = close+2
      } else if (/\s/.test(text[i])) i++
      else if (text.startsWith('/*',i)) {
        hadComment=true
        comment=n
        i+=2
      } else if (text[i]==='#') {hadComment=true;break}
      else if ('{};[]'.includes(text[i])) tokens.push({value:text[i++]})
      else if (text[i]==='"') {
        let word=''
        i++
        while (i<text.length && text[i]!=='"') {
          if (text[i]==='\\' && i+1<text.length) {
            i++
            if (!['"','\\'].includes(text[i])) fail(n,'Unsupported escape in a quoted value.')
          }
          word+=text[i++]
        }
        if (i===text.length) fail(n,'Close the quoted value before the end of the line.')
        else i++
        tokens.push({value:word,quoted:true})
      } else {
        const start = i++
        while (i<text.length && !/[\s{};[\]"#]/.test(text[i]) && !text.startsWith('/*',i)) i++
        tokens.push({value:text.slice(start,i)})
      }
    }
    if (!tokens.length) {
      ctx.omit(n,'Junos comment')
      continue
    }
    // Marked source rows are used for preview. Strip inline comments before
    // handing them to the engine, including comments spanning multiple rows.
    if (hadComment) line.text=tokens.map(t=>t.quoted?JSON.stringify(t.value):t.value).join(' ')
    const first = tokens[0].value
    if (first==='set' || first==='deactivate') {
      if (mode==='tree' || tokens.length<3 || tokens.length>128 || tokens.some(t=>!t.quoted && /^[{};]$/.test(t.value))) {
        fail(n,'Expected one complete set statement per line. Check lists and mixed input formats.')
        continue
      }
      mode='set'
      const words = tokens.slice(1).map(t=>t.value)
      if (first==='deactivate') {
        if (words.includes('[') || words.includes(']')) {
          fail(n,'Expand deactivation lists to individual paths before conversion.')
          continue
        }
        disabled.add(JSON.stringify(words))
        ctx.omit(n,'Deactivated Junos configuration path')
      } else add({n,words,lines:[n]})
      continue
    }
    if (mode==='set' || ['delete','replace:','activate','insert','rename'].includes(first)) {
      fail(n,'Import a complete Junos configuration instead of edits or mixed syntax.')
      continue
    }
    mode='tree'
    for (const token of tokens) {
      const word=token.value
      if (token.quoted || !['{','}',';'].includes(word)) {
        if (pending.length>=128) {fail(n,'Statement too long. Check missing semicolons.');return []}
        pending.push(word)
        if (spans.at(-1)!==n) spans.push(n)
        continue
      }
      if (word==='}') {
        if (pending.length) fail(n,'Missing semicolon before closing brace.')
        const frame=frames.pop()
        if (!frame) fail(n,'Unmatched closing brace.')
        else if (!frame.hasContent && !frame.inactive) fail(frame.n,'Empty block. Verify that all settings were exported.')
        ctx.omit(n,'End of Junos block')
      } else {
        const parent=frames.at(-1)
        if (parent) parent.hasContent=true
        const inactive = pending[0]==='inactive:' || !!parent?.inactive
        if (pending[0]==='inactive:') pending.shift()
        if (!pending.length) fail(n,'Missing Junos statement or block name.')
        if (word==='{') {
          if (frames.length>=32) {fail(n,'Junos hierarchy exceeds the nesting limit.');return []}
          const lines=[...new Set([...spans,n])]
          frames.push({n,words:pending,lines,inactive,hasContent:false})
          for (const row of lines) ctx.omit(row,inactive?'Inactive Junos configuration':'Junos block context')
        } else if (inactive) {
          for (const line of spans) ctx.omit(line,'Inactive Junos configuration')
          ctx.omit(n,'Inactive Junos configuration')
        } else {
          const lines=[...new Set([...frames.flatMap(f=>f.lines),...spans,n])]
          for (const line of spans) if (line!==n) ctx.omit(line,'Continued Junos statement')
          add({n,words:frames.flatMap(f=>f.words).concat(pending),lines})
        }
      }
      pending=[]
      spans=[]
    }
  }
  if (comment) fail(comment,'Unclosed block comment.')
  if (pending.length) fail(spans[0],'Incomplete Junos statement. Check the semicolon.')
  if (frames.length) fail(frames[0].n,'Truncated Junos hierarchy. Close all blocks.')
  if (!disabled.size) return leaves
  return leaves.filter(leaf=>{
    for (let i=1;i<=Math.min(leaf.words.length,128);i++) {
      if (disabled.has(JSON.stringify(leaf.words.slice(0,i)))) {
        ctx.omit(leaf.n,'Inactive Junos configuration')
        return false
      }
    }
    return true
  })
}
