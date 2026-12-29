import type {Mapping,OutputLine,Statement} from './types.ts'

// Adapters attach the complete originating scope. Narrow recognized leaf commands
// only within that scope. Keep the original scope for inherited or indirect rules.
function field(text:string):string|undefined{
  const t=text.trim().toLowerCase()
  const ip=/^(?:ip|ipv6) address ([\da-f:.]+)(?:\/|\s|$)/.exec(t)
  if(ip)return 'address '+ip[1]
  if(/^description /.test(t))return 'description'
  if(/^(no )?shut(?:down)?$/.test(t))return 'shutdown'
  if(/^ip access-group /.test(t))return 'filter '+t.split(' ').at(-1)
  if(/^(bgp |ospf )?router-id /.test(t))return 'router-id'
  const bgp=/^neighbor (\S+) (remote-as|route-map|send-community|update-source|shutdown|activate)\b/.exec(t)
  if(bgp)return bgp[1]+' '+bgp[2]+(bgp[2]==='route-map'?' '+t.split(' ').at(-1):'')
  const net=/^network ([\d.]+)(?:\/|\s|$)/.exec(t)
  if(net)return 'network '+net[1]
}

export function indexTrace(statements:Statement[],output:OutputLine[],mappings:Mapping[]){
  const ports=new Map(mappings.map(p=>[p.source,p.target]))
  const byField=new Set<number>()
  const fields=statements.map(s=>field(s.text))
  const reverse=output.map(o=>field(o.text))
  for(const [i,o] of output.entries()){
    if(!reverse[i])continue
    for(const n of o.lines) if(fields[n-1]===reverse[i]) byField.add(n)
  }
  for(const [i,o] of output.entries()){
    const relevant=o.lines.filter(n=>!byField.has(n)||fields[n-1]===reverse[i])
    // Some generated prerequisites only have a link to a source value.
    if(relevant.length)o.lines=relevant
    for(const n of o.lines){
      const s=statements[n-1]
      s.targets.push(i+1)
      if(s.status==='transformed'&&s.text.trim()===o.text.trim())s.status='preserved'
    }
  }
  for(const s of statements){
    if(s.status!=='preserved'&&s.status!=='transformed')continue
    const dst=s.object&&ports.get(s.object)
    if(dst&&/^interface\s/i.test(s.text.trim())){
      s.reason=dst===s.object?'Keep the logical interface '+dst+'.':'Map '+s.object+' to '+dst+' and carry over its settings.'
    }else if(fields[s.line-1]?.startsWith('address ')&&s.targets.length){
      s.reason='Keep the host address and network prefix in the target notation.'
    }else if(!s.targets.length){
      s.reason+=' No separate target command. Check the effective value and platform default.'
    }
  }
}
