'use strict';

// The assistant has no mutation API. It reads the selected snapshot or runs
// a bounded memory query. Speech and typed requests use the same parser.
const incidentAssistant=(()=>{
  function command(text) {
    const q=text.trim().toLowerCase().replace(/[.?!]+$/,'').trim();
    if(!q || q.length>200) return {type:'help'};
    if(/\b(approve|decline|reject|execute|submit|apply|launch|delete|sign out|run|start)\b/.test(q))
      return {type:'blocked'};
    const search=q.match(/^(?:search(?: memory)?(?: for)?|find|look up) (.+)$/);
    if(search) return {type:'search',query:search[1]};
    if(/\b(forecast|breach|prediction|predict|growth)\b/.test(q)) {
      const perMinute=q.match(/-?\d+(?:\.\d+)?/g);
      if(!perMinute) return {type:'forecast'};
      const growth=Number(perMinute[0]);
      return perMinute.length===1 && Number.isInteger(growth) && growth>=0 && growth<=20?
        {type:'forecast',growth}:{type:'range'};
    }
    if(/\b(recommend|recommendation|fix|plan|advice|recovery)\b/.test(q)) return {type:'plan'};
    if(/\b(agents?|advisers?)\b/.test(q)) return {type:'agents'};
    if(/\b(what happened|status|summary|summarize|brief|latency|error|errors|incident)\b/.test(q))
      return {type:'summary'};
    return {type:'help'};
  }

  async function respond(text,{run,activity,search,forecast}) {
    const request=command(text);
    switch(request.type) {
      case 'blocked': return 'I can inspect evidence only. Use the dashboard controls for changes.';
      case 'range': return 'Specify one growth rate from 0 to 20 percent per minute.';
      case 'help': return 'Try “What happened?”, “Forecast at 8%”, “Agent status” or “Find card failures”.';
      case 'search': {
        const {matches,method}=await search(request.query);
        const prefix=method==='fallback'?'Neural search unavailable. Using concept vectors. ':'';
        if(!matches.length) return prefix+'No verified outcomes match that search.';
        const m=matches[0];
        return prefix+matches.length+' matching outcome'+(matches.length===1?'':'s')+'. Closest match is '+
          m.name+'. '+m.status+'. '+actions[m.action]+'. Verification measured '+m.latency+' ms and '+m.errors+'% errors.';
      }
      case 'forecast': return forecast(request.growth);
      case 'agents': return activity?activity.roles.map(r=>r.name+' '+r.state).join('. ')+'.':
        'No agent activity is recorded for this selection.';
    }
    if(!run) return 'Select an incident from history or start a simulation first.';
    if(request.type==='plan') {
      const choice=run.proposal.choice;
      if(!choice) return 'No single recovery passed both trials. The incident remains escalated.';
      return (run.status==='Review'?'Pending operator review. ':'Recorded plan. ')+choice.action+
        '. At 10% extra traffic the trial measured '+choice.stress.ms+' ms and '+choice.stress.error+'% errors. Status is '+run.status+'.';
    }
    const sample=observe(run.state);
    const brief=run.brief?' Model interpretation from '+run.brief.citation+'. '+run.brief.summary:'';
    return run.name+'. '+run.status+'. Current latency is '+sample.ms+' ms with '+sample.error+'% errors.'+brief;
  }

  function attach(get,make,context) {
    const mic=get('microphone'), field=get('question'), answer=get('answer'), read=get('readAnswer');
    const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
    const speech=globalThis.speechSynthesis;
    let speechInput,sequence=0;
    function stop() {
      sequence++;
      speech?.cancel();
      read.textContent='Read aloud';
      read.hidden=true;
      if(speechInput) {
        const active=speechInput;
        speechInput=null;
        active.abort();
      }
      mic.textContent='Start mic';
      mic.setAttribute('aria-pressed','false');
    }
    async function ask(text) {
      stop();
      field.value=text;
      const current=sequence;
      answer.textContent='Checking…';
      try {
        const message=await respond(text,context());
        if(current!==sequence) return;
        answer.textContent=message;
        read.hidden=!speech;
      } catch {
        if(current===sequence) answer.textContent='Unable to check that request. Try again.';
      }
    }
    get('askForm').onsubmit=event=>{event.preventDefault();ask(field.value);};
    for (const example of ['What happened?','Forecast at 8%','Recovery plan','Agent status','Find card failures']) {
      const button=make('button',example);
      button.type='button';
      button.onclick=()=>ask(example);
      get('ideas').append(button);
    }
    if(!Recognition) {
      mic.disabled=true;
      get('micInfo').textContent='Speech recognition unavailable in this browser. Use the text field.';
    }
    mic.onclick=()=>{
      if(speechInput) {stop();answer.textContent='Microphone stopped.';return;}
      stop();
      try {
        const input=new Recognition();
        speechInput=input;
        input.continuous=false;
        input.interimResults=false;
        input.lang='en-US';
        input.onresult=event=>{
          if(input===speechInput) ask(event.results[0][0].transcript);
        };
        input.onerror=()=>{
          if(input!==speechInput) return;
          stop();
          answer.textContent='Speech unavailable. Check microphone permission or type a question.';
        };
        input.onend=()=>{
          if(input!==speechInput) return;
          speechInput=null;
          stop();
          answer.textContent='No question heard. Try again or type it.';
        };
        answer.textContent='Listening for one question…';
        mic.setAttribute('aria-pressed','true');
        mic.textContent='Stop mic';
        input.start();
      } catch {
        stop();
        answer.textContent='Microphone unavailable. Ask by typing instead.';
      }
    };
    read.onclick=()=>{
      if(speech.speaking) {speech.cancel();read.textContent='Read aloud';return;}
      const voice=speech.getVoices().find(v=>v.localService && /^en/i.test(v.lang));
      if(!voice) {read.textContent='No local English voice';return;}
      const line=new SpeechSynthesisUtterance(answer.textContent);
      line.voice=voice;
      line.onend=line.onerror=()=>{read.textContent='Read aloud';};
      read.textContent='Stop reading';
      speech.speak(line);
    };
    get('assistant').ontoggle=()=>{if(!get('assistant').open) stop();};
    globalThis.addEventListener?.('pagehide',stop);
    return ()=>{
      stop();
      field.value='';
      answer.textContent='Ask about status, the forecast or a verified outcome. Changes require dashboard controls.';
    };
  }
  return {command,respond,attach};
})();
if(typeof module!=='undefined') module.exports=incidentAssistant;
